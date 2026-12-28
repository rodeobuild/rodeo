//! The Blender reader (../src/read.ts) in Rust, step for step: the file's header and blocks, its struct table (SDNA),
//! and each field read by name in the file's own pointer size and byte order. read.ts says what each step is for;
//! this follows it line for line, with JavaScript's own number and text rules (rodeo_format::js).
//!
//! Errors: a read past the end of the data is a RangeError in the TypeScript (Fail::Range), which parseBlend turns into
//! "it ends early" and blendUvSums passes on with V8's own words; every other refusal is Fail::Msg with the TypeScript's
//! message. Fail::Hand hands the file to the TypeScript (a zstd stream codecs' zstd refuses).

use rodeo_format::js::{self, DATAVIEW_OUTSIDE};
use std::collections::HashMap;

/// A failure of the reader: what it throws, as the TypeScript does.
#[derive(Debug, Clone)]
pub enum Fail {
    /// a RangeError: a DataView read or a typed array past the data (its V8 message)
    Range(String),
    /// an Error with this message
    Msg(String),
    /// the input is handed to the TypeScript (read.ts's zstd decompressor), with the reason
    Hand(String),
}

pub type R<T> = Result<T, Fail>;

pub fn msg<T>(s: impl Into<String>) -> R<T> {
    Err(Fail::Msg(s.into()))
}

/// Hands the input to the TypeScript, which reads it (a case the module does not give to the bit).
pub fn hand(why: &str) -> Fail {
    Fail::Hand(why.to_string())
}

/// A position plus an offset, saturating (a field's offset can be past any file).
pub fn plus(a: usize, b: usize) -> usize {
    a.saturating_add(b)
}

pub fn damaged<T>(what: &str) -> R<T> {
    msg(format!("its {what} is damaged"))
}

/// The file's zstd magic (read.ts's ZSTD_MAGIC)
const ZSTD_MAGIC: [u8; 4] = [0x28, 0xb5, 0x2f, 0xfd];

/// The header: pointer size, byte order, its block header length and version.
#[derive(Clone, Copy)]
pub struct Header {
    pub ptr_size: usize,
    pub le: bool,
    pub header_len: usize,
    /// Blender 5.0's 64-bit block headers
    pub long: bool,
    /// the version the header names, as 280 for 2.80 (0 where it has no digits)
    pub version: f64,
}

#[derive(Clone)]
pub struct Field {
    pub type_: String,
    pub offset: usize,
    pub size: f64,
}

#[derive(Clone)]
pub struct Struct {
    pub name: String,
    pub size: usize,
    pub fields: HashMap<String, Field>,
}

/// A struct in the file (an index into the reader's structs), and where its bytes start in the file.
#[derive(Clone, Copy)]
pub struct Ref {
    pub s: usize,
    pub at: usize,
}

/// A block of the file: its code, its struct index (not used for DATA), its old address and its data.
#[derive(Clone)]
pub struct Block {
    pub code: [u8; 4],
    pub nr: f64,
    pub addr: u64,
    pub start: usize,
    pub len: usize,
}

/// A run of a block's data: where it starts in the file and how many bytes are left.
#[derive(Clone, Copy)]
pub struct Raw {
    pub at: usize,
    pub len: usize,
}

/// `ascii(b, at, n)`: n bytes from a position, each a character (zero bytes and all), up to the end of the data.
pub fn ascii(b: &[u8], at: usize, n: usize) -> String {
    let end = (at.saturating_add(n)).min(b.len());
    if at >= end {
        return String::new();
    }
    js::latin1(&b[at..end])
}

/// `Number(s) || 0`: the header's version digits.
fn version_of(s: &str) -> f64 {
    let n = js::to_number(s);
    if n.is_nan() || n == 0.0 {
        0.0
    } else {
        n
    }
}

/// The header: "BLENDER" then the pointer size and endianness, or Blender 5.0's longer one.
pub fn read_header(b: &[u8]) -> R<Header> {
    if ascii(b, 0, 7) != "BLENDER" {
        return msg("it isn't a Blender file");
    }
    if b.len() < 12 {
        return msg("it ends early");
    }
    // Blender 5.0 writes "BLENDER17-01v0500": header length, pointer size, format version, endianness, version
    let two = ascii(b, 7, 2);
    if two.len() == 2 && two.bytes().all(|c| c.is_ascii_digit()) {
        if ascii(b, 10, 2) != "01" {
            return msg("it is a Blender file format this reader doesn't know");
        }
        return Ok(Header {
            ptr_size: pointer_size(b.get(9).copied())?,
            le: endian(b.get(12).copied())?,
            header_len: js::to_number(&two) as usize,
            long: true,
            version: version_of(&ascii(b, 13, 4)),
        });
    }
    // "BLENDER-v404": a '-' for 8-byte pointers, '_' for 4, then 'v' (little endian) or 'V'
    Ok(Header {
        ptr_size: pointer_size(b.get(7).copied())?,
        le: endian(b.get(8).copied())?,
        header_len: 12,
        long: false,
        version: version_of(&ascii(b, 9, 3)),
    })
}

/// The pointer size a header byte names: '-' for 8 bytes, '_' for 4.
fn pointer_size(c: Option<u8>) -> R<usize> {
    match c {
        Some(0x2d) => Ok(8),
        Some(0x5f) => Ok(4),
        _ => msg("its header is damaged"),
    }
}

/// The endianness a header byte names: true for little endian ('v').
fn endian(c: Option<u8>) -> R<bool> {
    match c {
        Some(0x76) => Ok(true),
        Some(0x56) => Ok(false),
        _ => msg("its header is damaged"),
    }
}

/// A gzip file's deflate data, inflated: its header is skipped and the zlib wrapper inflate needs put back.
fn gunzip(b: &[u8]) -> R<Vec<u8>> {
    let flg = b.get(3).copied().unwrap_or(0);
    let at = |i: usize| -> usize { b.get(i).copied().unwrap_or(0) as usize };
    let mut p: usize = 10;
    if flg & 4 != 0 {
        p += 2 + (at(p) | (at(p + 1) << 8));
    }
    // a file name and a comment, each ended by a zero byte
    for bit in [8u8, 16] {
        if flg & bit != 0 {
            while p < b.len() && b[p] != 0 {
                p += 1;
            }
            p += 1;
        }
    }
    if flg & 2 != 0 {
        p += 2;
    }
    let body_len = (b.len() as i64) - (p as i64) + 2;
    // a z too short for its two header bytes is a RangeError in the TypeScript
    if body_len < 2 {
        return damaged_data();
    }
    let mut z = vec![0u8; body_len as usize];
    z[0] = 0x78;
    z[1] = 0x9c;
    if p < b.len() {
        z[2..].copy_from_slice(&b[p..]);
    }
    match rodeo_codecs::flate::inflate(&z) {
        Ok(out) => Ok(out),
        Err(_) => damaged_data(),
    }
}

fn damaged_data<T>() -> R<T> {
    msg("its compressed data is damaged")
}

/// The file's bytes, decompressed when zstd (Blender 3.0 on, through codecs' zstd, which gives fzstd's bytes) or gzip
/// (older) packed. A zstd stream codecs refuses is handed to the TypeScript, whose fzstd either reads it (two edge cases
/// codecs leaves to it) or calls the data damaged.
pub fn unpack(b: &[u8]) -> R<std::borrow::Cow<'_, [u8]>> {
    if b.len() >= 4 && b[..4] == ZSTD_MAGIC {
        return match rodeo_codecs::zstd::decompress(b) {
            Ok(out) => Ok(std::borrow::Cow::Owned(out)),
            Err(_) => Err(Fail::Hand("a zstd stream codecs refuses".into())),
        };
    }
    if b.len() >= 2 && b[0] == 0x1f && b[1] == 0x8b {
        return Ok(std::borrow::Cow::Owned(gunzip(b)?));
    }
    Ok(std::borrow::Cow::Borrowed(b))
}

/// Reads a whole file's data from its unpacked bytes: the reader's state, through the read methods of `read.rs`.
pub struct Reader<'a> {
    pub b: &'a [u8],
    pub le: bool,
    pub ptr_size: usize,
    pub version: f64,
    pub structs: Vec<Struct>,
    pub struct_index: HashMap<String, usize>,
    pub blocks: Vec<Block>,
    /// blocks with data, by old address (sorted by address, the stable order of read.ts)
    pub by_addr: Vec<usize>,
    /// blocks with data, by their exact old address; several blocks can share one address in 5.0 files, longest first
    pub exact: HashMap<u64, Vec<usize>>,
    /// how many of each thing was left out, in the order first counted (read.ts's `skipped` record)
    pub skipped: Vec<(String, f64)>,
    /// the surfaces read so far, by material address
    pub surfaces: HashMap<u64, crate::scene::Surface>,
    /// the object's world matrices (worldOf's cache), by the object's struct position
    pub worlds: HashMap<usize, Vec<f64>>,
    /// the textures read so far, in order
    pub textures: Vec<rodeo_format::Obj>,
    /// the index of each image's texture (-1 when it is not read), by the image's address
    pub texture_at: HashMap<u64, i64>,
    /// the lines of the curves read, each an object of its points, its closed flag and its tag
    pub lines: Vec<rodeo_format::Obj>,
    /// the lamps read, each an object of its kind and its placing
    pub lights: Vec<rodeo_format::Obj>,
    /// the cameras, each as a saved view with its object's address
    pub cameras: Vec<(rodeo_format::Obj, u64)>,
    /// the objects with a visible base in the first view layer (null where the file has no view layer): see hiddenIn
    pub view_bases: Option<Option<std::collections::HashSet<usize>>>,
    /// how many objects come in hidden, on the class Hidden in Blender
    pub hidden_count: u64,
    /// the faces the file's smoothed meshes may still have
    pub room: f64,
}

/// A surface's values (read.ts's Surface).
pub use crate::scene::Surface;

impl<'a> Reader<'a> {
    /// `new Reader(bytes)`: the header, the blocks, the struct table, and the blocks by address.
    pub fn new(b: &'a [u8]) -> R<Reader<'a>> {
        let h = read_header(b)?;
        let mut r = Reader {
            b,
            le: h.le,
            ptr_size: h.ptr_size,
            version: h.version,
            structs: Vec::new(),
            struct_index: HashMap::new(),
            blocks: Vec::new(),
            by_addr: Vec::new(),
            exact: HashMap::new(),
            skipped: Vec::new(),
            surfaces: HashMap::new(),
            worlds: HashMap::new(),
            textures: Vec::new(),
            texture_at: HashMap::new(),
            lines: Vec::new(),
            lights: Vec::new(),
            cameras: Vec::new(),
            view_bases: None,
            hidden_count: 0,
            room: rodeo_subdiv::SMOOTH_MAX_FACES,
        };
        r.read_blocks(h)?;
        let dna = match r.blocks.iter().find(|b| &b.code == b"DNA1") {
            Some(d) => d.clone(),
            None => return msg("it has no struct table"),
        };
        r.read_sdna(dna.start, dna.len)?;
        let mut by_addr: Vec<usize> = (0..r.blocks.len()).filter(|&i| r.blocks[i].len > 0 && r.blocks[i].addr != 0).collect();
        by_addr.sort_by(|&x, &y| r.blocks[x].addr.cmp(&r.blocks[y].addr));
        for &i in &by_addr {
            r.exact.entry(r.blocks[i].addr).or_default().push(i);
        }
        for list in r.exact.values_mut() {
            list.sort_by(|&x, &y| r.blocks[y].len.cmp(&r.blocks[x].len));
        }
        r.by_addr = by_addr;
        Ok(r)
    }

    // ---- DataView reads: positions past the data are RangeErrors ----------------------------------------------------

    /// The n bytes at `at`, or a RangeError past the data.
    pub fn rd(&self, at: usize, n: usize) -> R<&'a [u8]> {
        match at.checked_add(n) {
            Some(end) if end <= self.b.len() => Ok(&self.b[at..end]),
            _ => Err(Fail::Range(DATAVIEW_OUTSIDE.into())),
        }
    }

    pub fn u8_at(&self, at: usize) -> R<u8> {
        Ok(self.rd(at, 1)?[0])
    }

    pub fn u16_at(&self, at: usize) -> R<u16> {
        let s = self.rd(at, 2)?;
        Ok(if self.le { u16::from_le_bytes([s[0], s[1]]) } else { u16::from_be_bytes([s[0], s[1]]) })
    }

    pub fn u32_at(&self, at: usize) -> R<u32> {
        let s = self.rd(at, 4)?;
        let a = [s[0], s[1], s[2], s[3]];
        Ok(if self.le { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) })
    }

    pub fn i32_at(&self, at: usize) -> R<i32> {
        Ok(self.u32_at(at)? as i32)
    }

    pub fn u64_at(&self, at: usize) -> R<u64> {
        let s = self.rd(at, 8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(s);
        Ok(if self.le { u64::from_le_bytes(a) } else { u64::from_be_bytes(a) })
    }

    pub fn i64_at(&self, at: usize) -> R<i64> {
        Ok(self.u64_at(at)? as i64)
    }

    pub fn f32_at(&self, at: usize) -> R<f64> {
        Ok(f32::from_bits(self.u32_at(at)?) as f64)
    }

    pub fn f64_at(&self, at: usize) -> R<f64> {
        Ok(f64::from_bits(self.u64_at(at)?))
    }

    /// A pointer's address: 8 bytes, or 4 for a 32-bit file.
    pub fn read_ptr(&self, at: usize) -> R<u64> {
        if self.ptr_size == 8 {
            self.u64_at(at)
        } else {
            Ok(self.u32_at(at)? as u64)
        }
    }

    // ---- blocks and structs --------------------------------------------------------------------------------------

    /// Every block up to ENDB: the block header is 16 bytes and a pointer (or 32 bytes in Blender 5.0).
    fn read_blocks(&mut self, h: Header) -> R<()> {
        let mut p = h.header_len;
        loop {
            if p + 4 > self.b.len() {
                return msg("it ends early");
            }
            if ascii(self.b, p, 4) == "ENDB" {
                break;
            }
            let (len, addr, nr, start);
            if h.long {
                len = self.i64_at(p + 16)?;
                addr = self.u64_at(p + 8)?;
                nr = self.i64_at(p + 24)? as f64;
                start = p + 32;
            } else {
                len = self.i32_at(p + 4)? as i64;
                addr = self.read_ptr(p + 8)?;
                nr = self.i32_at(p + 12 + self.ptr_size)? as f64;
                start = p + 16 + self.ptr_size;
            }
            if len < 0 || (start as i128) + (len as i128) > self.b.len() as i128 {
                return msg("it ends early");
            }
            let mut code = [0u8; 4];
            code.copy_from_slice(&self.b[p..p + 4]);
            self.blocks.push(Block { code, nr, addr, start, len: len as usize });
            p = start + len as usize;
        }
        Ok(())
    }

    /// The struct table: names, types, their lengths, then each struct's fields with offsets worked out from the sizes.
    fn read_sdna(&mut self, start: usize, len: usize) -> R<()> {
        let end = start + len;
        let mut q = start;
        let word = |this: &Self, q: &mut usize, w: &str| -> R<()> {
            if ascii(this.b, *q, 4) != w {
                return damaged("struct table");
            }
            *q += 4;
            Ok(())
        };
        let align = |q: &mut usize| {
            *q = start + ((*q - start + 3) & !3);
        };
        let count = |this: &Self, q: &mut usize| -> R<usize> {
            let n = this.i32_at(*q)?;
            *q += 4;
            if n < 0 || (n as i64) > len as i64 {
                return damaged("struct table");
            }
            Ok(n as usize)
        };
        let strings = |this: &Self, q: &mut usize, n: usize| -> R<Vec<String>> {
            let mut out = Vec::new();
            for _ in 0..n {
                let at = *q;
                while *q < end && this.b[*q] != 0 {
                    *q += 1;
                }
                if *q >= end {
                    return damaged("struct table");
                }
                out.push(js::decode_utf8(&this.b[at..*q]));
                *q += 1;
            }
            Ok(out)
        };
        word(self, &mut q, "SDNA")?;
        word(self, &mut q, "NAME")?;
        let nn = count(self, &mut q)?;
        let names = strings(self, &mut q, nn)?;
        align(&mut q);
        word(self, &mut q, "TYPE")?;
        let nt = count(self, &mut q)?;
        let types = strings(self, &mut q, nt)?;
        align(&mut q);
        word(self, &mut q, "TLEN")?;
        let mut tlen: Vec<u16> = Vec::with_capacity(types.len());
        for i in 0..types.len() {
            tlen.push(self.u16_at(q + 2 * i)?);
        }
        q += 2 * types.len();
        align(&mut q);
        word(self, &mut q, "STRC")?;
        let ns = count(self, &mut q)?;
        for _ in 0..ns {
            let t = self.u16_at(q)?;
            let nf = self.u16_at(q + 2)?;
            q += 4;
            let mut fields: HashMap<String, Field> = HashMap::new();
            let mut offset: f64 = 0.0;
            for _ in 0..nf {
                let ft = self.u16_at(q)? as usize;
                let fnm = self.u16_at(q + 2)? as usize;
                q += 4;
                // a name, type or struct index past the table is undefined in the TypeScript, which gives NaN sizes or a
                // TypeError: the TypeScript reads such a file
                let raw = match names.get(fnm) {
                    Some(s) => s.clone(),
                    None => return Err(hand("a field name past the table")),
                };
                if ft >= types.len() || tlen.len() <= ft {
                    return Err(hand("a field type past the table"));
                }
                // "*next" and "(*update)()" are pointers; "mat[4][4]" is 16 of its type
                let head = raw.split('[').next().unwrap_or("");
                let name: String = head.chars().filter(|&c| !(c == '*' || c == '(' || c == ')' || js::is_space(c))).collect();
                let mut n: f64 = 1.0;
                for d in bracket_numbers(&raw) {
                    n *= d;
                }
                let base = if raw.contains('*') { self.ptr_size as f64 } else { tlen[ft] as f64 };
                let size = base * n;
                let type_ = types[ft].clone();
                fields.insert(name, Field { type_, offset: offset as usize, size });
                offset += size;
            }
            if t as usize >= types.len() {
                return Err(hand("a struct type past the table"));
            }
            let tname = types[t as usize].clone();
            let size = tlen[t as usize] as usize;
            let idx = self.structs.len();
            self.structs.push(Struct { name: tname.clone(), size, fields });
            self.struct_index.insert(tname, idx);
        }
        Ok(())
    }

    pub fn struct_named(&self, name: &str) -> R<usize> {
        match self.struct_index.get(name) {
            Some(&i) => Ok(i),
            None => msg(format!("its layout has no {name} struct")),
        }
    }

    /// `field(r, names)`: the first of the names the struct has.
    pub fn field(&self, r: Ref, names: &[&str]) -> R<Field> {
        let s = &self.structs[r.s];
        for n in names {
            if let Some(f) = s.fields.get(*n) {
                return Ok(f.clone());
            }
        }
        msg(format!("its layout has no {}.{}", s.name, names[0]))
    }

    pub fn has(&self, r: Ref, names: &[&str]) -> bool {
        names.iter().any(|n| self.structs[r.s].fields.contains_key(*n))
    }

    /// `num(r, names)`: a field's number, read as its type says.
    pub fn num(&self, r: Ref, names: &[&str]) -> R<f64> {
        let f = self.field(r, names)?;
        let at = plus(r.at, f.offset);
        match f.type_.as_str() {
            "float" => self.f32_at(at),
            "double" => self.f64_at(at),
            "char" | "int8_t" => Ok(self.u8_at(at)? as i8 as f64),
            "uchar" => Ok(self.u8_at(at)? as f64),
            "short" => Ok(self.u16_at(at)? as i16 as f64),
            "ushort" => Ok(self.u16_at(at)? as f64),
            "int" => Ok(self.i32_at(at)? as f64),
            "uint" => Ok(self.u32_at(at)? as f64),
            "int64_t" => Ok(self.i64_at(at)? as f64),
            "uint64_t" => Ok(self.u64_at(at)? as f64),
            other => msg(format!("its layout has a {other} field, {}, that isn't read", names[0])),
        }
    }

    /// A field that holds a pointer: the address it points to.
    pub fn ptr(&self, r: Ref, names: &[&str]) -> R<u64> {
        let f = self.field(r, names)?;
        self.read_ptr(plus(r.at, f.offset))
    }

    /// A pointer field, or zero when this version of the file has no such field.
    pub fn opt_ptr(&self, r: Ref, names: &[&str]) -> R<u64> {
        if self.has(r, names) {
            self.ptr(r, names)
        } else {
            Ok(0)
        }
    }

    /// A field's text, up to its first zero byte.
    pub fn str_field(&self, r: Ref, names: &[&str]) -> R<String> {
        let f = self.field(r, names)?;
        let at = plus(r.at, f.offset);
        let lim = plus(at, f.size as usize);
        let mut end = at;
        while end < lim && end < self.b.len() && self.b[end] != 0 {
            end += 1;
        }
        let start = at.min(self.b.len());
        Ok(js::decode_utf8(&self.b[start..end.min(self.b.len()).max(start)]))
    }

    /// A field that is itself a struct, in place.
    pub fn sub(&self, r: Ref, names: &[&str]) -> R<Ref> {
        let f = self.field(r, names)?;
        Ok(Ref { s: self.struct_named(&f.type_)?, at: plus(r.at, f.offset) })
    }

    /// A field's numbers, n of them, as floats.
    pub fn floats(&self, r: Ref, names: &[&str], n: usize) -> R<Vec<f64>> {
        let f = self.field(r, names)?;
        if f.size < (4 * n) as f64 {
            return msg(format!("its layout has a {} that is too short", names[0]));
        }
        let mut out = Vec::with_capacity(n);
        for i in 0..n {
            out.push(self.f32_at(plus(r.at, f.offset) + 4 * i)?);
        }
        Ok(out)
    }

    /// The block that holds an old address, if any.
    pub fn block_at(&self, addr: u64) -> Option<usize> {
        if addr == 0 {
            return None;
        }
        // a block at exactly this address first: Blender 5.0's old addresses can overlap
        if let Some(own) = self.exact.get(&addr) {
            return own.first().copied();
        }
        let arr = &self.by_addr;
        let (mut lo, mut hi) = (0isize, arr.len() as isize - 1);
        let mut best: isize = -1;
        while lo <= hi {
            let mid = (lo + hi) >> 1;
            if self.blocks[arr[mid as usize]].addr <= addr {
                best = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        if best < 0 {
            return None;
        }
        let bi = arr[best as usize];
        let b = &self.blocks[bi];
        if (addr as u128) < (b.addr as u128) + (b.len as u128) {
            Some(bi)
        } else {
            None
        }
    }

    /// The struct at an old address, of the named type, if the file has it.
    pub fn ref_of(&self, addr: u64, name: &str) -> R<Option<Ref>> {
        let bi = match self.block_at(addr) {
            Some(bi) => bi,
            None => return Ok(None),
        };
        let s = self.struct_named(name)?;
        let b = &self.blocks[bi];
        let off = (addr - b.addr) as usize;
        if off + self.structs[s].size > b.len {
            return Ok(None);
        }
        Ok(Some(Ref { s, at: b.start + off }))
    }

    /// The struct of the named type at an old address (see read.ts's structAt: a count picks among blocks sharing it).
    pub fn struct_at(&self, addr: u64, name: &str, count: Option<f64>) -> R<Option<Ref>> {
        if addr == 0 {
            return Ok(None);
        }
        let list = match self.exact.get(&addr) {
            Some(l) => l,
            None => return self.ref_of(addr, name),
        };
        let s = self.struct_named(name)?;
        let size = self.structs[s].size;
        let fits: Vec<usize> = list.iter().copied().filter(|&bi| size <= self.blocks[bi].len).collect();
        let mut want: Option<usize> = None;
        if let Some(c) = count {
            for &bi in &fits {
                if self.num(Ref { s, at: self.blocks[bi].start }, &["size"])? == c {
                    want = Some(bi);
                    break;
                }
            }
        }
        match want.or(fits.first().copied()) {
            Some(bi) => Ok(Some(Ref { s, at: self.blocks[bi].start })),
            None => Ok(None),
        }
    }

    /// The n-th struct of an array at an old address, or None when no block at that address holds it.
    pub fn array_at(&self, addr: u64, name: &str, i: usize) -> R<Option<Ref>> {
        let s = self.struct_named(name)?;
        let size = self.structs[s].size;
        let list = if addr == 0 { None } else { self.exact.get(&addr) };
        let found = list.and_then(|l| l.iter().copied().find(|&bi| (i + 1) * size <= self.blocks[bi].len));
        Ok(found.map(|bi| Ref { s, at: self.blocks[bi].start + i * size }))
    }

    /// The n-th struct of an array at an old address; a refusal when it is not there.
    pub fn elem(&self, addr: u64, name: &str, i: usize) -> R<Ref> {
        match self.array_at(addr, name, i)? {
            Some(r) => Ok(r),
            None => damaged(&format!("{name} array")),
        }
    }

    /// The data at an old address: where it starts in the file, and its length.
    pub fn raw(&self, addr: u64) -> Option<Raw> {
        let bi = self.block_at(addr)?;
        let b = &self.blocks[bi];
        let off = (addr - b.addr) as usize;
        Some(Raw { at: b.start + off, len: b.len - off })
    }

    /// A ListBase's items, each of the named struct type, in order.
    pub fn list(&self, r: Ref, names: &[&str], item: &str) -> R<Vec<Ref>> {
        let mut out: Vec<Ref> = Vec::new();
        let mut seen: std::collections::HashSet<usize> = std::collections::HashSet::new();
        let base = self.sub(r, names)?;
        let mut addr = self.ptr(base, &["first"])?;
        loop {
            let it = match self.ref_of(addr, item)? {
                Some(it) => it,
                None => break,
            };
            if seen.contains(&it.at) {
                break;
            }
            seen.insert(it.at);
            out.push(it);
            addr = self.ptr(it, &["next"])?;
        }
        Ok(out)
    }
}

/// The numbers in a name's brackets: "mat[4][4]" gives 4 and 4 (`/\[(\d+)\]/g`).
fn bracket_numbers(s: &str) -> Vec<f64> {
    let mut out = Vec::new();
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'[' {
            let mut j = i + 1;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            if j > i + 1 && j < b.len() && b[j] == b']' {
                out.push(js::to_number(&s[i + 1..j]));
                i = j + 1;
                continue;
            }
        }
        i += 1;
    }
    out
}

//! Binary USD (usdc.ts's `readCrate`), step for step: the table of contents, TOKENS (LZ4), STRINGS, FIELDS, FIELDSETS,
//! PATHS (the path tree's jumps), SPECS (each spec's fields and kind) and the value reps (inline or in the file, arrays,
//! integers in Pixar's coding over LZ4, dictionaries, time samples). A read past the bytes is `CErr::Range`, the
//! RangeError the TypeScript throws (parseLayer maps it to "cut short"); the messages the TypeScript throws are `Msg`.

use crate::layer::{pair_set, Arena, MAX_DEPTH};
use crate::lval::{str_of, str_or, LVal, OMap};
use rodeo_format::js;
use std::collections::{HashMap, HashSet};

#[derive(Debug)]
pub enum CErr {
    /// a RangeError: a read past the bytes, or an array longer than JavaScript holds
    Range,
    Msg(String),
}

type C<T> = Result<T, CErr>;

/// Past this many bytes a typed array can't be had (the TypeScript's allocation fails for it).
const MAX_BUFFER: f64 = 4294967296.0;

const ATTRIBUTE: f64 = 1.0;
const PRIM: f64 = 6.0;
const PSEUDO_ROOT: f64 = 7.0;
const RELATIONSHIP: f64 = 8.0;
const SPECIFIERS: [&str; 3] = ["def", "over", "class"];

/// A value rep: 64 bits as two halves.
#[derive(Clone, Copy, Debug)]
pub struct Rep {
    pub lo: u32,
    pub hi: u32,
}

fn rep_type(r: Rep) -> u32 {
    (r.hi >> 16) & 0xff
}
fn is_array(r: Rep) -> bool {
    r.hi & 0x8000_0000 != 0
}
fn is_inlined(r: Rep) -> bool {
    r.hi & 0x4000_0000 != 0
}
fn is_compressed(r: Rep) -> bool {
    r.hi & 0x2000_0000 != 0
}
fn payload(r: Rep) -> f64 {
    (r.hi & 0xffff) as f64 * 4294967296.0 + r.lo as f64
}

/// The vector types: components and how each is stored (d double, f float, h half, i int).
fn vector_of(t: u32) -> Option<(usize, u8)> {
    Some(match t {
        19 => (2, b'd'),
        20 => (2, b'f'),
        21 => (2, b'h'),
        22 => (2, b'i'),
        23 => (3, b'd'),
        24 => (3, b'f'),
        25 => (3, b'h'),
        26 => (3, b'i'),
        27 => (4, b'd'),
        28 => (4, b'f'),
        29 => (4, b'h'),
        30 => (4, b'i'),
        _ => return None,
    })
}
fn quat_of(t: u32) -> Option<u8> {
    match t {
        16 => Some(b'd'),
        17 => Some(b'f'),
        18 => Some(b'h'),
        _ => None,
    }
}
fn matrix_of(t: u32) -> Option<usize> {
    match t {
        13 => Some(2),
        14 => Some(3),
        15 => Some(4),
        _ => None,
    }
}

/// IEEE half precision bits as a number.
fn half(h: u16) -> f64 {
    let e = ((h >> 10) & 31) as i32;
    let m = (h & 1023) as f64;
    let s = if h & 0x8000 != 0 { -1.0 } else { 1.0 };
    if e == 0 {
        s * m * js::pow(2.0, -24.0)
    } else if e == 31 {
        if m != 0.0 {
            f64::NAN
        } else {
            s * f64::INFINITY
        }
    } else {
        s * (1.0 + m / 1024.0) * js::pow(2.0, (e - 15) as f64)
    }
}

/// An LZ4 block: the bytes written below `cap` (positions past it are dropped, as a typed array drops them), and where
/// the block's output ends (it can run past `cap`). Reads past `src` are undefined, as the TypeScript's are.
fn lz4(src: &[u8], cap: f64) -> C<(Vec<u8>, f64)> {
    let len = src.len() as f64;
    let mut out: Vec<u8> = Vec::new();
    let mut i: f64 = 0.0;
    let mut o: f64 = 0.0;
    let get = |k: f64| -> Option<u8> {
        if k >= 0.0 && k < len && k.fract() == 0.0 {
            Some(src[k as usize])
        } else {
            None
        }
    };
    let ensure = |out: &mut Vec<u8>, upto: f64| {
        let t = upto.min(cap);
        if t > 0.0 && (out.len() as f64) < t {
            out.resize(t as usize, 0);
        }
    };
    while i < len {
        let token = src[i as usize];
        i += 1.0;
        let mut lit = (token >> 4) as f64;
        if lit == 15.0 {
            loop {
                let b = get(i);
                i += 1.0;
                match b {
                    Some(b) => {
                        lit += b as f64;
                        if b != 255 {
                            break;
                        }
                    }
                    None => {
                        lit = f64::NAN;
                        break;
                    }
                }
            }
        }
        // out.set(src.subarray(i, i + lit), o)
        let chunk = js::subarray(src, i, i + lit);
        if o + chunk.len() as f64 > cap {
            return Err(CErr::Range);
        }
        for (k, &b) in chunk.iter().enumerate() {
            let p = o + k as f64;
            if p < cap {
                ensure(&mut out, p + 1.0);
                out[p as usize] = b;
            }
        }
        if lit.is_nan() {
            return Err(CErr::Msg("a compressed section is damaged".into()));
        }
        i += lit;
        o += lit;
        ensure(&mut out, o);
        if i >= len {
            break;
        }
        let lo = get(i).unwrap_or(0) as u32;
        let hi = get(i + 1.0).unwrap_or(0) as u32;
        let offset = lo | (hi << 8);
        i += 2.0;
        let mut mlen = (token & 15) as f64;
        if mlen == 15.0 {
            loop {
                let b = get(i);
                i += 1.0;
                match b {
                    Some(b) => {
                        mlen += b as f64;
                        if b != 255 {
                            break;
                        }
                    }
                    None => {
                        mlen = f64::NAN;
                        break;
                    }
                }
            }
        }
        mlen += 4.0;
        if offset == 0 || offset as f64 > o {
            return Err(CErr::Msg("a compressed section is damaged".into()));
        }
        if !mlen.is_nan() {
            let mut k = 0.0;
            while k < mlen {
                if o < cap {
                    ensure(&mut out, o + 1.0);
                    let v = out[(o - offset as f64) as usize];
                    out[o as usize] = v;
                }
                k += 1.0;
                o += 1.0;
            }
        }
    }
    Ok((out, o))
}

/// Pixar's fast compression: a chunk count (0 for one block), then LZ4 blocks, each but a lone one after its size.
/// The result is the first `max` bytes of the output (an array of `max` bytes in the TypeScript, cut to what was written).
fn decompress(src: &[u8], max: f64) -> C<Vec<u8>> {
    if max > MAX_BUFFER {
        return Err(CErr::Range);
    }
    if src.is_empty() {
        return Ok(Vec::new());
    }
    let chunks = src[0];
    if chunks == 0 {
        let (buf, o) = lz4(&src[1..], max)?;
        return Ok(clamp_out(buf, o, max));
    }
    let mut out: Vec<u8> = Vec::new();
    let mut o_total = 0.0f64;
    let mut at = 1.0f64;
    for _ in 0..chunks {
        if !(at >= 0.0 && at + 4.0 <= src.len() as f64) {
            return Err(CErr::Range);
        }
        let a = at as usize;
        let size = i32::from_le_bytes([src[a], src[a + 1], src[a + 2], src[a + 3]]) as f64;
        at += 4.0;
        let body = js::subarray(src, at, at + size);
        let cap = (max - o_total).max(0.0);
        let (buf, o) = lz4(body, cap)?;
        let base = o_total as usize;
        if out.len() < base + buf.len() {
            out.resize(base + buf.len(), 0);
        }
        out[base..base + buf.len()].copy_from_slice(&buf);
        o_total += o;
        at += size;
    }
    Ok(clamp_out(out, o_total, max))
}

fn clamp_out(mut buf: Vec<u8>, o: f64, max: f64) -> Vec<u8> {
    let n = o.min(max).max(0.0) as usize;
    if buf.len() < n {
        buf.resize(n, 0);
    }
    buf.truncate(n);
    buf
}

/// The integer coding read.ts's usdc.ts calls decodeInts: a common delta, 2-bit codes, then the deltas.
fn decode_ints(data: &[u8], n: f64, wide: bool) -> C<Vec<f64>> {
    let size = if wide { 8.0 } else { 4.0 };
    let dv = |at: f64, w: usize| -> C<&[u8]> {
        if at >= 0.0 && at + w as f64 <= data.len() as f64 {
            Ok(&data[at as usize..at as usize + w])
        } else {
            Err(CErr::Range)
        }
    };
    let common = if wide {
        i64::from_le_bytes(dv(0.0, 8)?.try_into().unwrap()) as f64
    } else {
        i32::from_le_bytes(dv(0.0, 4)?.try_into().unwrap()) as f64
    };
    let mut at = size + (js::to_int32(n * 2.0 + 7.0) >> 3) as f64;
    let count = n as u64;
    let mut out: Vec<f64> = Vec::with_capacity((count as usize).min(4 * data.len() + 8));
    let mut prev = 0.0f64;
    for i in 0..count {
        let byte = data.get((size as u64 + (i >> 2)) as usize).copied().unwrap_or(0) as u32;
        let code = (byte >> ((i & 3) * 2)) & 3;
        let d: f64;
        if code == 0 {
            d = common;
        } else if code == 1 {
            d = if wide { i16::from_le_bytes(dv(at, 2)?.try_into().unwrap()) as f64 } else { dv(at, 1)?[0] as i8 as f64 };
            at += if wide { 2.0 } else { 1.0 };
        } else if code == 2 {
            d = if wide { i32::from_le_bytes(dv(at, 4)?.try_into().unwrap()) as f64 } else { i16::from_le_bytes(dv(at, 2)?.try_into().unwrap()) as f64 };
            at += if wide { 4.0 } else { 2.0 };
        } else {
            d = if wide { i64::from_le_bytes(dv(at, 8)?.try_into().unwrap()) as f64 } else { i32::from_le_bytes(dv(at, 4)?.try_into().unwrap()) as f64 };
            at += size;
        }
        prev = if wide { prev + d } else { js::to_int32(prev + d) as f64 };
        out.push(prev);
    }
    Ok(out)
}

#[derive(Clone, Copy)]
enum Item {
    Token,
    Str,
    Path,
    Num64,
    /// a reference of a list operation: its asset, prim, a layer offset and a dictionary, read and dropped
    Ref35,
    Payload,
}

/// The reader's state: the bytes, its position, and the tables read from the file.
pub struct Crate<'a> {
    b: &'a [u8],
    pos: f64,
    version: f64,
    tokens: Vec<String>,
    strings: Vec<u32>,
    paths: HashMap<i64, String>,
    fields: Vec<(String, Rep)>,
    field_sets: Vec<f64>,
    depth: u32,
    arena: &'a mut Arena,
}

fn lookup_index(n: f64, len: usize) -> Option<usize> {
    js::index_of(n, len)
}

impl<'a> Crate<'a> {
    fn idx(&self, size: usize) -> C<usize> {
        if self.pos >= 0.0 && self.pos.fract() == 0.0 && self.pos + size as f64 <= self.b.len() as f64 {
            Ok(self.pos as usize)
        } else {
            Err(CErr::Range)
        }
    }
    fn u8(&mut self) -> C<u8> {
        let i = self.idx(1)?;
        self.pos += 1.0;
        Ok(self.b[i])
    }
    fn bytes<const N: usize>(&mut self) -> C<[u8; N]> {
        let i = self.idx(N)?;
        self.pos += N as f64;
        Ok(self.b[i..i + N].try_into().unwrap())
    }
    fn u32(&mut self) -> C<u32> {
        Ok(u32::from_le_bytes(self.bytes::<4>()?))
    }
    fn i32(&mut self) -> C<i32> {
        Ok(i32::from_le_bytes(self.bytes::<4>()?))
    }
    fn u64(&mut self) -> C<f64> {
        let lo = self.u32()?;
        let hi = self.u32()?;
        Ok(hi as f64 * 4294967296.0 + lo as f64)
    }
    fn i64(&mut self) -> C<f64> {
        Ok(i64::from_le_bytes(self.bytes::<8>()?) as f64)
    }
    fn f32(&mut self) -> C<f64> {
        Ok(f32::from_le_bytes(self.bytes::<4>()?) as f64)
    }
    fn f64(&mut self) -> C<f64> {
        Ok(f64::from_le_bytes(self.bytes::<8>()?))
    }
    fn u16(&mut self) -> C<u16> {
        // read at the position, then move past it (the TypeScript moves first, then reads the bytes it moved over)
        let at = self.pos;
        self.pos += 2.0;
        if at < 0.0 || at.fract() != 0.0 || at + 2.0 > self.b.len() as f64 {
            return Err(CErr::Range);
        }
        Ok(u16::from_le_bytes([self.b[at as usize], self.b[at as usize + 1]]))
    }
    fn take(&mut self, n: f64) -> &'a [u8] {
        let out = js::subarray(self.b, self.pos, self.pos + n);
        self.pos += n;
        out
    }

    /// `n` integers stored compressed, after their compressed size.
    fn ints(&mut self, n: f64, wide: bool) -> C<Vec<f64>> {
        let size = self.u64()?;
        let src = self.take(size);
        let shifted = (js::to_int32(n * 2.0 + 7.0) >> 3) as f64;
        let max = (if wide { 8.0 } else { 4.0 }) * (n + 1.0) + shifted;
        let work = decompress(src, max)?;
        decode_ints(&work, n, wide)
    }

    fn string_u32(&mut self) -> C<String> {
        let i = self.u32()?;
        Ok(self.string(i))
    }
    fn token_u32(&mut self) -> C<String> {
        let i = self.u32()? as f64;
        Ok(self.token(i))
    }
    fn path_u32(&mut self) -> C<String> {
        let i = self.u32()? as f64;
        Ok(self.path_of(i))
    }
    fn token(&self, i: f64) -> String {
        match lookup_index(i, self.tokens.len()) {
            Some(k) => self.tokens[k].clone(),
            None => String::new(),
        }
    }
    fn string(&self, i: u32) -> String {
        match self.strings.get(i as usize) {
            Some(&s) => self.token(s as f64),
            None => self.token(-1.0),
        }
    }
    fn path_of(&self, i: f64) -> String {
        if i.fract() == 0.0 && i.abs() < 9.0e15 {
            self.paths.get(&(i as i64)).cloned().unwrap_or_default()
        } else {
            String::new()
        }
    }

    fn enter(&mut self) {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            panic!("the binary layer nests too deep");
        }
    }

    fn component(&mut self, kind: u8) -> C<f64> {
        Ok(match kind {
            b'd' => self.f64()?,
            b'f' => self.f32()?,
            b'h' => half(self.u16()?),
            _ => self.i32()? as f64,
        })
    }

    fn item(&mut self, kind: Item) -> C<LVal> {
        Ok(match kind {
            Item::Token => LVal::Str(self.token_u32()?),
            Item::Str => LVal::Str(self.string_u32()?),
            Item::Path => LVal::Path(self.path_u32()?),
            Item::Num64 => LVal::Num(self.f64()?),
            Item::Payload => self.payload_of()?,
            Item::Ref35 => {
                let asset = self.string_u32()?;
                let prim = self.path_u32()?;
                self.f64()?;
                self.f64()?;
                self.dictionary()?;
                ref_of(asset, prim)
            }
        })
    }

    /// `n` items of a kind, the count read first (a JavaScript Array.from over it).
    fn vector(&mut self, kind: Item) -> C<Vec<LVal>> {
        let n = self.u64()?;
        if n > 4294967295.0 {
            return Err(CErr::Range);
        }
        let mut out = Vec::new();
        let mut i = 0.0;
        while i < n {
            out.push(self.item(kind)?);
            i += 1.0;
        }
        Ok(out)
    }

    /// A list operation: a header of which lists it holds, each read in turn; deleted and ordered lists are read, not kept.
    fn list_op(&mut self, kind: Item) -> C<LVal> {
        let h = self.u8()?;
        let mut out = Vec::new();
        for bit in [2u8, 4, 32, 64, 8, 16] {
            if h & bit == 0 {
                continue;
            }
            let items = self.vector(kind)?;
            if bit != 8 && bit != 16 {
                out.extend(items);
            }
        }
        Ok(LVal::List(out))
    }

    fn payload_of(&mut self) -> C<LVal> {
        let asset = self.string_u32()?;
        let prim = self.path_u32()?;
        if self.version >= 800.0 {
            self.f64()?;
            self.f64()?;
        }
        Ok(ref_of(asset, prim))
    }

    /// A dictionary's value: an offset from where it is written to the value's rep, which the next entry follows.
    fn nested(&mut self) -> C<LVal> {
        let start = self.pos;
        let at = start + self.i64()?;
        self.pos = at;
        let rep = Rep { lo: self.u32()?, hi: self.u32()? };
        let v = self.unpack(rep)?;
        self.pos = at + 8.0;
        Ok(v)
    }

    fn dictionary(&mut self) -> C<LVal> {
        let n = self.u64()?;
        let mut out: OMap<LVal> = OMap::new();
        let mut i = 0.0;
        while i < n {
            let key = self.string_u32()?;
            let v = self.nested()?;
            out.set(&key, v);
            i += 1.0;
        }
        Ok(LVal::Dict(out))
    }

    fn variant_map(&mut self) -> C<LVal> {
        let n = self.u64()?;
        let mut out = Vec::new();
        let mut i = 0.0;
        while i < n {
            let set = self.string_u32()?;
            let variant = self.string_u32()?;
            out.push(LVal::List(vec![LVal::Str(set), LVal::Str(variant)]));
            i += 1.0;
        }
        Ok(LVal::List(out))
    }

    fn scalar(&mut self, t: u32) -> C<LVal> {
        if let Some((n, kind)) = vector_of(t) {
            let mut out = Vec::with_capacity(n);
            for _ in 0..n {
                out.push(LVal::Num(self.component(kind)?));
            }
            return Ok(LVal::List(out));
        }
        if let Some(kind) = quat_of(t) {
            let i = self.component(kind)?;
            let j = self.component(kind)?;
            let k = self.component(kind)?;
            let w = self.component(kind)?;
            return Ok(LVal::List(vec![LVal::Num(w), LVal::Num(i), LVal::Num(j), LVal::Num(k)]));
        }
        if let Some(dim) = matrix_of(t) {
            let mut rows = Vec::with_capacity(dim);
            for _ in 0..dim {
                let mut row = Vec::with_capacity(dim);
                for _ in 0..dim {
                    row.push(LVal::Num(self.f64()?));
                }
                rows.push(LVal::List(row));
            }
            return Ok(LVal::List(rows));
        }
        Ok(match t {
            1 => LVal::Bool(self.u8()? != 0),
            2 => LVal::Num(self.u8()? as f64),
            3 => LVal::Num(self.i32()? as f64),
            4 => LVal::Num(self.u32()? as f64),
            5 | 6 => LVal::Num(self.i64()?),
            7 => LVal::Num(half(self.u16()?)),
            8 => LVal::Num(self.f32()?),
            9 => LVal::Num(self.f64()?),
            10 => LVal::Str(self.string_u32()?),
            11 => LVal::Str(self.token_u32()?),
            12 => LVal::Asset(self.token_u32()?),
            _ => LVal::Null,
        })
    }

    /// The value of a rep (read.ts's `unpack` over the crate's reps).
    fn unpack(&mut self, rep: Rep) -> C<LVal> {
        self.enter();
        let r = self.unpack_inner(rep);
        self.depth -= 1;
        r
    }

    fn unpack_inner(&mut self, rep: Rep) -> C<LVal> {
        let t = rep_type(rep);
        if is_array(rep) {
            return self.array(rep, t);
        }
        if is_inlined(rep) {
            let x = rep.lo;
            let p = payload(rep);
            let byte = |i: u32| -> f64 {
                let q = p / 2f64.powi(8 * i as i32);
                ((js::to_int32(q) & 0xff) as u8 as i8) as f64
            };
            if let Some((n, _)) = vector_of(t) {
                return Ok(LVal::List((0..n as u32).map(|i| LVal::Num(byte(i))).collect()));
            }
            if let Some(dim) = matrix_of(t) {
                let rows = (0..dim as u32).map(|i| LVal::List((0..dim as u32).map(|j| LVal::Num(if i == j { byte(i) } else { 0.0 })).collect())).collect();
                return Ok(LVal::List(rows));
            }
            return Ok(match t {
                1 => LVal::Bool(x != 0),
                2 => LVal::Num((x & 0xff) as f64),
                3 | 5 => LVal::Num(js::to_int32(x as f64) as f64),
                4 | 6 => LVal::Num(x as f64),
                7 => LVal::Num(half((x & 0xffff) as u16)),
                8 | 9 => LVal::Num(f32::from_bits(x) as f64),
                10 => LVal::Str(self.string(x)),
                11 => LVal::Str(self.token(x as f64)),
                12 => LVal::Asset(self.token(x as f64)),
                31 => LVal::Null,
                _ => LVal::Num(x as f64),
            });
        }
        let at = payload(rep);
        let back = self.pos;
        self.pos = at;
        let r = self.payload_value(t, at);
        self.pos = back;
        r
    }

    fn payload_value(&mut self, t: u32, at: f64) -> C<LVal> {
        match t {
            31 => self.dictionary(),
            32 => self.list_op(Item::Token),
            33 => self.list_op(Item::Str),
            34 => self.list_op(Item::Path),
            35 => self.list_op(Item::Ref35),
            45 => self.variant_map(),
            47 => self.payload_of(),
            55 => self.list_op(Item::Payload),
            40 => Ok(LVal::List(self.vector(Item::Path)?)),
            41 => Ok(LVal::List(self.vector(Item::Token)?)),
            48 => Ok(LVal::List(self.vector(Item::Num64)?)),
            50 => Ok(LVal::List(self.vector(Item::Str)?)),
            46 => self.samples_of(at),
            _ => self.scalar(t),
        }
    }

    /// A time-sampled attribute's value at its earliest time: the times' offset, then the values' offset.
    fn samples_of(&mut self, at: f64) -> C<LVal> {
        self.pos = at;
        let times_at = at + self.i64()?;
        self.pos = times_at;
        let rep = Rep { lo: self.u32()?, hi: self.u32()? };
        let times = self.unpack(rep)?;
        let offset_at = times_at + 8.0;
        self.pos = offset_at;
        let values_at = offset_at + self.i64()?;
        self.pos = values_at;
        let n = self.u64()?;
        let mut values = Vec::new();
        let mut i = 0.0;
        while i < n {
            let rep = Rep { lo: self.u32()?, hi: self.u32()? };
            values.push(self.unpack(rep)?);
            i += 1.0;
        }
        let times = match times {
            LVal::List(t) => t,
            _ => return Ok(LVal::Null),
        };
        let mut first: Option<usize> = None;
        let m = (n as usize).min(times.len());
        for k in 0..m {
            if let LVal::Num(t) = times[k] {
                let better = match first {
                    None => true,
                    Some(f) => match times[f] {
                        LVal::Num(tf) => t < tf,
                        _ => false,
                    },
                };
                if better {
                    first = Some(k);
                }
            }
        }
        Ok(match first {
            None => LVal::Null,
            Some(f) => values.get(f).cloned().unwrap_or(LVal::Undef),
        })
    }

    fn array(&mut self, rep: Rep, t: u32) -> C<LVal> {
        let at = payload(rep);
        if at == 0.0 {
            return Ok(LVal::List(Vec::new()));
        }
        let back = self.pos;
        self.pos = at;
        let r = self.array_body(rep, t);
        self.pos = back;
        r
    }

    fn array_body(&mut self, rep: Rep, t: u32) -> C<LVal> {
        if self.version < 500.0 {
            self.u32()?;
        }
        let n = if self.version < 700.0 { self.u32()? as f64 } else { self.u64()? };
        let packed = is_compressed(rep);
        let count = |n: f64| -> C<()> {
            if n > 4294967295.0 {
                Err(CErr::Range)
            } else {
                Ok(())
            }
        };
        if t == 3 || t == 4 || t == 5 || t == 6 {
            let wide = t == 5 || t == 6;
            if packed && self.version >= 500.0 {
                return Ok(LVal::List(self.ints(n, wide)?.into_iter().map(LVal::Num).collect()));
            }
            count(n)?;
            let mut out = Vec::new();
            let mut i = 0.0;
            while i < n {
                out.push(LVal::Num(match t {
                    3 => self.i32()? as f64,
                    4 => self.u32()? as f64,
                    _ => self.i64()?,
                }));
                i += 1.0;
            }
            return Ok(LVal::List(out));
        }
        if t == 7 || t == 8 || t == 9 {
            if packed && self.version >= 600.0 {
                let code = self.u8()?;
                if code == b'i' {
                    return Ok(LVal::List(self.ints(n, false)?.into_iter().map(LVal::Num).collect()));
                }
                if code == b't' {
                    let size = self.u32()? as f64;
                    count(size)?;
                    let mut lut = Vec::new();
                    let mut i = 0.0;
                    while i < size {
                        lut.push(self.scalar(t)?);
                        i += 1.0;
                    }
                    let ids = self.ints(n, false)?;
                    let out = ids
                        .into_iter()
                        .map(|k| match lookup_index(k, lut.len()) {
                            Some(x) => lut[x].clone(),
                            None => LVal::Undef,
                        })
                        .collect();
                    return Ok(LVal::List(out));
                }
                return Err(CErr::Msg("an array is compressed in a way this doesn't know".into()));
            }
            count(n)?;
            return self.repeat(n, t);
        }
        if t == 10 || t == 11 || t == 12 || t == 1 || t == 2 || vector_of(t).is_some() || quat_of(t).is_some() || matrix_of(t).is_some() {
            count(n)?;
            return self.repeat(n, t);
        }
        Ok(LVal::Null)
    }

    fn repeat(&mut self, n: f64, t: u32) -> C<LVal> {
        let mut out = Vec::new();
        let mut i = 0.0;
        while i < n {
            out.push(self.scalar(t)?);
            i += 1.0;
        }
        Ok(LVal::List(out))
    }
}

fn own_get(r: &mut Crate<'_>, own: &OMap<Rep>, k: &str) -> C<Option<LVal>> {
    match own.get(k).copied() {
        Some(rep) => Ok(Some(r.unpack(rep)?)),
        None => Ok(None),
    }
}

fn ref_of(asset: String, prim: String) -> LVal {
    if !asset.is_empty() && !prim.is_empty() {
        LVal::AssetPath(asset, prim)
    } else if !asset.is_empty() {
        LVal::Asset(asset)
    } else {
        LVal::Path(prim)
    }
}

fn seek_to(r: &mut Crate<'_>, sections: &HashMap<String, f64>, name: &str) -> bool {
    match sections.get(name) {
        Some(&at) => {
            r.pos = at;
            true
        }
        None => false,
    }
}

/// `Path::last_slash`: the index of the last "/" (JavaScript's lastIndexOf), as a byte index, or None.
fn last_of(s: &str, c: char) -> Option<usize> {
    s.rfind(c)
}

/// `s.slice(0, lastIndexOf(c))` with -1 taken as the string's last unit cut off (JavaScript's slice(0, -1)); `None`
/// when that cut leaves half a surrogate pair, which no key holds.
fn prefix_before(s: &str, at: Option<usize>) -> Option<String> {
    match at {
        Some(p) => Some(s[..p].to_string()),
        None => {
            let mut it = s.chars();
            let last = it.next_back();
            match last {
                None => Some(String::new()),
                Some(c) if (c as u32) > 0xffff => None,
                Some(_) => Some(it.as_str().to_string()),
            }
        }
    }
}

/// `s.slice(lastIndexOf(c) + 1)`: the text after the last `c`, or the whole string when there is none.
fn name_after(s: &str, c: char) -> String {
    match last_of(s, c) {
        Some(p) => s[p + c.len_utf8()..].to_string(),
        None => s.to_string(),
    }
}

/// Whether a name is a variant's `{set=variant}`, as `^\{[^=}]+=[^}]+\}$` reads it (`two` set `=` `variant` parts).
fn variant_pair(n: &str) -> Option<(String, String)> {
    let b = n.as_bytes();
    if b.len() < 5 || b[0] != b'{' || b[b.len() - 1] != b'}' {
        return None;
    }
    let inner = &n[1..n.len() - 1];
    if inner.contains('}') {
        return None;
    }
    let eq = inner.find('=')?;
    if eq == 0 || eq + 1 >= inner.len() {
        return None;
    }
    Some((inner[..eq].to_string(), inner[eq + 1..].to_string()))
}

fn is_variant_name(n: &str) -> bool {
    variant_pair(n).is_some()
}

/// The layer metadata and root prims of a binary USD layer (`readCrate`), as arena indices.
pub fn read_crate(bytes: &[u8], arena: &mut Arena) -> C<(OMap<LVal>, Vec<usize>)> {
    let g = |k: usize| bytes.get(k).map(|&x| x as f64);
    let version = match (g(8), g(9), g(10)) {
        (Some(a), Some(b), Some(c)) => a * 10000.0 + b * 100.0 + c,
        _ => f64::NAN,
    };
    if version < 400.0 {
        return Err(CErr::Msg(format!("it is binary USD of version {}.{}.{}, older than this reads (0.4.0 and on)", bytes[8], bytes[9], bytes[10])));
    }
    let mut r = Crate { b: bytes, pos: 16.0, version, tokens: Vec::new(), strings: Vec::new(), paths: HashMap::new(), fields: Vec::new(), field_sets: Vec::new(), depth: 0, arena };
    r.pos = r.u64()?;
    let mut sections: HashMap<String, f64> = HashMap::new();
    let mut n = r.u64()?;
    while n > 0.0 {
        let raw = r.take(16.0);
        let full = js::decode_utf8(raw);
        let name = match full.find('\0') {
            Some(p) => full[..p].to_string(),
            None => full,
        };
        sections.insert(name, r.u64()?);
        r.u64()?;
        n -= 1.0;
    }

    if seek_to(&mut r, &sections, "TOKENS") {
        let n = r.u64()?;
        let size = r.u64()?;
        let sz = r.u64()?;
        let chars = decompress(r.take(sz), size)?;
        let text = js::decode_utf8(&chars);
        let mut tokens: Vec<String> = text.split('\0').map(|s| s.to_string()).collect();
        let keep = (n.max(0.0)).min(tokens.len() as f64) as usize;
        tokens.truncate(keep);
        r.tokens = tokens;
    }
    if seek_to(&mut r, &sections, "STRINGS") {
        let n = r.u64()?;
        if n > 4294967295.0 {
            return Err(CErr::Range);
        }
        let mut strings = Vec::new();
        let mut i = 0.0;
        while i < n {
            strings.push(r.u32()?);
            i += 1.0;
        }
        r.strings = strings;
    }
    if seek_to(&mut r, &sections, "FIELDS") {
        let n = r.u64()?;
        let names = r.ints(n, false)?;
        let sz = r.u64()?;
        let reps = decompress(r.take(sz), n * 8.0)?;
        let mut fields = Vec::new();
        for (i, t) in names.iter().enumerate() {
            let name = r.token(*t);
            let at = i * 8;
            let rd = |k: usize| -> C<u32> {
                if k + 4 <= reps.len() {
                    Ok(u32::from_le_bytes([reps[k], reps[k + 1], reps[k + 2], reps[k + 3]]))
                } else {
                    Err(CErr::Range)
                }
            };
            let lo = rd(at)?;
            let hi = rd(at + 4)?;
            fields.push((name, Rep { lo, hi }));
        }
        r.fields = fields;
    }
    if seek_to(&mut r, &sections, "FIELDSETS") {
        let n = r.u64()?;
        r.field_sets = r.ints(n, false)?;
    }
    if seek_to(&mut r, &sections, "PATHS") {
        let count = r.u64()?;
        if count > 4294967295.0 {
            return Err(CErr::Range);
        }
        let n = r.u64()?;
        let index = r.ints(n, false)?;
        let element = r.ints(n, false)?;
        let jumps = r.ints(n, false)?;
        walk_paths(&mut r, &index, &element, &jumps);
    }

    // the specs
    let mut meta: OMap<LVal> = OMap::new();
    let mut by_path: Vec<(String, usize)> = Vec::new();
    let mut by_index: HashMap<String, usize> = HashMap::new();
    let mut roots: Vec<String> = Vec::new();
    let mut attrs: Vec<(String, f64, OMap<Rep>)> = Vec::new();
    if seek_to(&mut r, &sections, "SPECS") {
        let n = r.u64()?;
        let path_index = r.ints(n, false)?;
        let set_index = r.ints(n, false)?;
        let kinds = r.ints(n, false)?;
        let mut s = 0usize;
        while (s as f64) < n {
            let path = r.path_of(path_index[s]);
            let mut own: OMap<Rep> = OMap::new();
            let mut f = set_index[s];
            while f < r.field_sets.len() as f64 {
                let fs = match lookup_index(f, r.field_sets.len()) {
                    Some(k) => r.field_sets[k],
                    None => break,
                };
                if fs < 0.0 {
                    break;
                }
                if let Some((name, rep)) = lookup_index(fs, r.fields.len()).map(|k| r.fields[k].clone()) {
                    own.set(&name, rep);
                }
                f += 1.0;
            }
            let kind = kinds[s];
            if kind == PSEUDO_ROOT {
                for k in ["defaultPrim", "metersPerUnit", "upAxis", "startTimeCode", "endTimeCode", "timeCodesPerSecond", "customLayerData", "comment", "documentation", "subLayers"] {
                    if let Some(rep) = own.get(k).copied() {
                        let v = r.unpack(rep)?;
                        meta.set(k, v);
                    }
                }
                if let Some(rep) = own.get("primChildren").copied() {
                    if let LVal::List(kids) = r.unpack(rep)? {
                        roots.extend(kids.iter().map(str_of));
                    }
                }
            } else if kind == PRIM {
                let mut pm: OMap<LVal> = OMap::new();
                for k in ["active", "references", "payload", "kind", "instanceable", "variantSelection"] {
                    if let Some(rep) = own.get(k).copied() {
                        let v = r.unpack(rep)?;
                        pm.set(k, v);
                    }
                }
                let kids = match own.get("primChildren").copied() {
                    Some(rep) => Some(r.unpack(rep)?),
                    None => None,
                };
                let specifier = match own.get("specifier").copied() {
                    Some(rep) => Some(r.unpack(rep)?),
                    None => None,
                };
                let ty = match own.get("typeName").copied() {
                    Some(rep) => str_or(Some(&r.unpack(rep)?), ""),
                    None => String::new(),
                };
                let spec = match specifier {
                    Some(LVal::Num(x)) if x == 0.0 || x == 1.0 || x == 2.0 => SPECIFIERS[x as usize].to_string(),
                    _ => "def".to_string(),
                };
                let order = match &kids {
                    Some(LVal::List(items)) => Some(items.iter().map(str_of).collect()),
                    _ => None,
                };
                let name = name_after(&path, '/');
                let idx = r.arena.push(crate::layer::Prim { spec, ty, name, meta: pm, attrs: OMap::new(), children: Vec::new(), variants: Vec::new(), order });
                match by_index.get(&path) {
                    Some(&pos) => by_path[pos].1 = idx,
                    None => {
                        by_index.insert(path.clone(), by_path.len());
                        by_path.push((path.clone(), idx));
                    }
                }
            } else if kind == ATTRIBUTE || kind == RELATIONSHIP {
                attrs.push((path, kind, own));
            }
            s += 1;
        }
    }
    let by_key = |by_path: &Vec<(String, usize)>, by_index: &HashMap<String, usize>, k: &str| -> Option<usize> { by_index.get(k).map(|&p| by_path[p].1) };
    for (path, kind, own) in &attrs {
        let prefix = prefix_before(path, last_of(path, '.'));
        let prim = prefix.and_then(|k| by_key(&by_path, &by_index, &k));
        let name = name_after(path, '.');
        let p = match prim {
            Some(p) => p,
            None => continue,
        };
        if *kind == RELATIONSHIP {
            if let Some(LVal::List(targets)) = own_get(&mut r, own, "targetPaths")? {
                if !targets.is_empty() {
                    let v = if targets.len() == 1 { targets[0].clone() } else { LVal::List(targets) };
                    r.arena.prims[p].attrs.set(&name, v);
                }
            }
            continue;
        }
        let v = own_get(&mut r, own, "default")?;
        let sampled = if v.is_none() { own_get(&mut r, own, "timeSamples")? } else { None };
        if let Some(v) = v {
            r.arena.prims[p].attrs.set(&name, v);
        } else if let Some(s) = sampled {
            r.arena.prims[p].attrs.set(&name, s);
        }
        if let Some(LVal::List(connect)) = own_get(&mut r, own, "connectionPaths")? {
            if !connect.is_empty() {
                r.arena.prims[p].attrs.set(&format!("{}.connect", name), connect[0].clone());
            }
        }
        if let Some(LVal::Str(interp)) = own_get(&mut r, own, "interpolation")? {
            r.arena.prims[p].attrs.set(&format!("{}#interpolation", name), LVal::Str(interp));
        }
    }

    // a variant's contents sit under its `{set=variant}` path, which often has no spec of its own; the array's
    // holes (paths no index names) are passed over, so only the paths that were set are visited, in index order
    let mut keys: Vec<i64> = r.paths.keys().copied().filter(|&k| (0..=4294967294).contains(&k)).collect();
    keys.sort_unstable();
    for k in keys {
        let path = r.paths[&k].clone();
        if path.is_empty() || by_index.contains_key(&path) {
            continue;
        }
        let name = name_after(&path, '/');
        if !is_variant_name(&name) {
            continue;
        }
        let idx = r.arena.push(crate::layer::Prim { spec: "over".into(), ty: String::new(), name, meta: OMap::new(), attrs: OMap::new(), children: Vec::new(), variants: Vec::new(), order: None });
        by_index.insert(path.clone(), by_path.len());
        by_path.push((path, idx));
    }

    // each prim's children, in the order it lists them (else as the specs came); a variant's path goes into its
    // prim's variants by set and variant name
    let mut under: HashMap<String, Vec<String>> = HashMap::new();
    for (path, _) in &by_path {
        let parent = match prefix_before(path, last_of(path, '/')) {
            Some(p) if !p.is_empty() => p,
            Some(_) => "/".to_string(),
            None => format!("\u{1}{}", path),
        };
        let name = name_after(path, '/');
        under.entry(parent).or_default().push(name);
    }
    for (path, idx) in by_path.clone() {
        let ordered: Vec<String> = r.arena.prims[idx].order.clone().unwrap_or_default();
        let mut names = ordered.clone();
        if let Some(list) = under.get(&path) {
            for n in list {
                if !ordered.contains(n) {
                    names.push(n.clone());
                }
            }
        }
        for n in names {
            let c = match by_key(&by_path, &by_index, &format!("{}/{}", path, n)) {
                Some(c) => c,
                None => continue,
            };
            if let Some((set, variant)) = variant_pair(&n) {
                let mut found = false;
                for (s, list) in r.arena.prims[idx].variants.iter_mut() {
                    if *s == set {
                        pair_set(list, &variant, c);
                        found = true;
                        break;
                    }
                }
                if !found {
                    let mut list: Vec<(String, usize)> = Vec::new();
                    pair_set(&mut list, &variant, c);
                    r.arena.prims[idx].variants.push((set, list));
                }
            } else {
                r.arena.prims[idx].children.push(c);
            }
        }
    }
    let top: Vec<String> = if !roots.is_empty() { roots } else { under.get("/").cloned().unwrap_or_default() };
    let prims: Vec<usize> = top.iter().filter_map(|n| by_key(&by_path, &by_index, &format!("/{}", n))).collect();
    Ok((meta, prims))
}

/// The PATHS section's walk: each index named once, the jumps saying where each path's children and siblings are.
fn walk_paths(r: &mut Crate, index: &[f64], element: &[f64], jumps: &[f64]) {
    #[derive(Clone)]
    enum Par {
        Null,
        Undef,
        S(String),
    }
    let par_str = |p: &Par| -> String {
        match p {
            Par::Null => "null".into(),
            Par::Undef => "undefined".into(),
            Par::S(s) => s.clone(),
        }
    };
    let mut visited: HashSet<u64> = HashSet::new();
    let mut pending: Vec<(f64, Par)> = vec![(0.0, Par::Null)];
    while let Some((mut cur, mut parent)) = pending.pop() {
        loop {
            let i = cur;
            cur += 1.0;
            let valid = lookup_index(i, index.len());
            if let Some(k) = valid {
                if !visited.insert(k as u64) {
                    break;
                }
            }
            let key = valid.map(|k| index[k] as i64);
            match parent {
                Par::Null => {
                    parent = Par::S("/".into());
                    if let Some(k) = key {
                        r.paths.insert(k, "/".into());
                    }
                }
                _ => {
                    let el = valid.map(|k| element[k]);
                    let name = match el {
                        Some(e) => r.token(e.abs()),
                        None => String::new(),
                    };
                    let neg = matches!(el, Some(e) if e < 0.0);
                    let value = if neg {
                        format!("{}.{}", par_str(&parent), name)
                    } else if matches!(&parent, Par::S(s) if s == "/") {
                        format!("/{}", name)
                    } else {
                        format!("{}/{}", par_str(&parent), name)
                    };
                    if let Some(k) = key {
                        r.paths.insert(k, value);
                    }
                }
            }
            let j = valid.map(|k| jumps[k]);
            let child = matches!(j, Some(x) if x > 0.0 || x == -1.0);
            let sibling = matches!(j, Some(x) if x >= 0.0);
            if child {
                if sibling {
                    pending.push((i + j.unwrap(), parent.clone()));
                }
                parent = match key.and_then(|k| r.paths.get(&k).cloned()) {
                    Some(s) => Par::S(s),
                    None => Par::Undef,
                };
            }
            if !(child || sibling) {
                break;
            }
        }
    }
}


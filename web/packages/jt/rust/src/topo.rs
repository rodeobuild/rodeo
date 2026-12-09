//! jtTopoMesh.ts in Rust: the topologically compressed rep of a JT 9 or JT 10 Tri-Strip LOD. The packets (JT 9's CDP2
//! framing, JT 10's CDP3), the BITLENGTH decoders, the dual vertex-face mesh and its mesh decoder, and the vertex
//! records. Step for step as the TypeScript, the same values to the bit.
//!
//! The TypeScript indexes plain JS arrays with numbers that may be negative or past their end, and the mesh decoder
//! relies on what JS gives back (a hole reads as undefined, which `?? -1` turns into -1 and `===` never matches; a
//! negative index is a property kept apart from the elements). Slots mirrors that exactly.

use std::collections::{HashMap, HashSet};

use rodeo_format::js::{to_int32, to_uint32};

use crate::jtcodecs::{arithmetic_symbols, unpack_residuals, CdpSource, CodeTextBits, Predictor, ProbEntry};
use crate::R;

const CDP_NULL: i64 = 0;
const CDP_BITLENGTH: i64 = 1;
const CDP_ARITHMETIC: i64 = 3;
const CDP_CHOPPER: i64 = 4;
const CDP_MOVE_TO_FRONT: i64 = 5;

/// The longest run of one value a zero-width BITLENGTH codetext may give (its values read no bits).
const MAX_UNIFORM_RUN: i64 = 1 << 24;
/// How deep a chopper or move-to-front packet may nest its own packets: real files nest one or two.
const MAX_CDP_DEPTH: u32 = 32;
/// The most slots a dual mesh may hold, and the most one record may have.
const MAX_MESH_SLOTS: i64 = 1 << 27;
const MAX_RECORD_SLOTS: i64 = 1 << 24;
/// The largest magnitude a stream symbol may have (the TypeScript's MAX_SYMBOL).
const MAX_SYMBOL: f64 = 4294967296.0;

/// What a slot reads as when nothing was ever written there (JS undefined).
const HOLE: i32 = i32::MIN;

fn err<T>(msg: &str) -> R<T> {
    Err(msg.to_string())
}

// ---------------------------------------------------------------------------------------------------------------
// Bits and bytes
// ---------------------------------------------------------------------------------------------------------------

/// Bits read most significant first from a byte array (the TypeScript's MsbBits).
struct MsbBits<'a> {
    bytes: &'a [u8],
    end: i64,
    pos: i64,
}

impl<'a> MsbBits<'a> {
    fn new(bytes: &'a [u8], end: i64) -> MsbBits<'a> {
        MsbBits { bytes, end, pos: 0 }
    }

    /// The next `n` bits as an unsigned number; `n` below 1 reads nothing.
    fn u(&mut self, n: i64) -> R<u64> {
        if n < 1 {
            return Ok(0);
        }
        if n > 32 {
            return err("a JT topology field wider than 32 bits");
        }
        if self.pos + n > self.end {
            return err("a JT topology codetext runs past its bit length");
        }
        let mut v: u64 = 0;
        for _ in 0..n {
            let byte = self.bytes.get((self.pos >> 3) as usize).copied().unwrap_or(0);
            v = v * 2 + ((byte >> (7 - (self.pos & 7))) & 1) as u64;
            self.pos += 1;
        }
        Ok(v)
    }

    /// The next `n` bits as two's complement; `n` below 1 reads nothing and gives zero.
    fn i(&mut self, n: i64) -> R<i64> {
        if n < 1 {
            return Ok(0);
        }
        let v = self.u(n)? as i64;
        Ok(if v >= 1i64 << (n - 1) { v - (1i64 << n) } else { v })
    }
}

fn i32_at(bytes: &[u8], pos: usize) -> R<i32> {
    if pos + 4 > bytes.len() {
        return err("a JT topology field past the segment");
    }
    Ok(i32::from_le_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]]))
}

fn take_i32(s: &mut CdpSource) -> R<i64> {
    let v = i32_at(s.bytes, s.pos)? as i64;
    s.pos += 4;
    Ok(v)
}

fn take_u32(s: &mut CdpSource) -> R<i64> {
    let v = i32_at(s.bytes, s.pos)? as u32 as i64;
    s.pos += 4;
    Ok(v)
}

fn take_u8(s: &mut CdpSource) -> R<i64> {
    if s.pos + 1 > s.bytes.len() {
        return err("a JT topology field past the segment");
    }
    let v = s.bytes[s.pos] as i64;
    s.pos += 1;
    Ok(v)
}

fn read_u64(s: &mut CdpSource) -> R<u64> {
    let lo = take_u32(s)? as u64;
    let hi = take_u32(s)? as u64;
    Ok((hi << 32) | lo)
}

/// Bit width of a symbol range (the TypeScript's bitFieldWidth): the bits its value needs; zero needs none.
pub fn bit_field_width(d: i64) -> i64 {
    let s = d as u32;
    let folded = s ^ (s >> 31);
    (32 - folded.leading_zeros()) as i64
}

// ---------------------------------------------------------------------------------------------------------------
// The BITLENGTH codecs
// ---------------------------------------------------------------------------------------------------------------

/// The BITLENGTH codec's Decode2 (JT 9): a fixed width, or widths that change by runs. Must use every bit.
pub fn decode_bitlength2(code_text: &[u8], bit_length: i64, expected: i64) -> R<Vec<f64>> {
    let mut b = MsbBits::new(code_text, bit_length);
    let mut out: Vec<f64> = Vec::new();
    if b.u(1)? == 0 {
        let min_bits = b.i(6)?;
        let max_bits = b.i(6)?;
        let min_symbol = b.i(min_bits)?;
        let max_symbol = b.i(max_bits)?;
        let width = bit_field_width(max_symbol - min_symbol);
        if width == 0 && expected > MAX_UNIFORM_RUN {
            return err("a JT bitlength codetext of zero width runs too long");
        }
        while (out.len() as i64) < expected {
            let v = b.u(width)? as i64;
            out.push((v + min_symbol) as f64);
        }
    } else {
        let mean = b.i(32)?;
        let val_bits = b.u(3)? as i64;
        let len_bits = b.u(3)? as i64;
        let decr = -(2f64.powi(val_bits as i32 - 1));
        let incr = 2f64.powi(val_bits as i32 - 1) - 1.0;
        let mut cur_width: i64 = 0;
        let mut i: i64 = 0;
        while i < expected {
            let before = b.pos;
            let mut delta: i64;
            loop {
                delta = b.i(val_bits)?;
                cur_width += delta;
                if !((delta as f64) == decr || (delta as f64) == incr) {
                    break;
                }
            }
            let run = b.u(len_bits)? as i64;
            // a run of nothing that reads no bits would loop for ever: the stream is damaged
            if run == 0 && b.pos == before {
                return err("a JT bitlength codetext makes no progress");
            }
            for _ in 0..run {
                let v = b.i(cur_width)?;
                out.push((v + mean) as f64);
            }
            i += run;
        }
    }
    if b.pos != bit_length || out.len() as i64 != expected {
        return err("a JT bitlength codetext did not use all its bits");
    }
    Ok(out)
}

/// A nibble-coded number of JT 10's Decode3, with its JS 32-bit shifts.
fn nibbler(b: &mut MsbBits) -> R<i32> {
    let mut res: i32 = 0;
    let mut n: i64 = 0;
    loop {
        let u4 = b.u(4)? as i32;
        res |= u4.wrapping_shl(((n * 4) & 31) as u32);
        let more = b.u(1)?;
        n += 1;
        if more == 0 {
            break;
        }
    }
    let sw = n * 4;
    if sw < 32 {
        res = res.wrapping_shl((32 - sw) as u32) >> ((32 - sw) as u32);
    }
    Ok(res)
}

/// The BITLENGTH codec's Decode3 (JT 10): the widths and mean are nibble-coded, the values as Decode2.
pub fn decode_bitlength3(code_text: &[u8], bit_length: i64, expected: i64) -> R<Vec<f64>> {
    let mut b = MsbBits::new(code_text, bit_length);
    let mut out: Vec<f64> = Vec::new();
    if b.u(1)? == 0 {
        let min_symbol = nibbler(&mut b)? as i64;
        let max_symbol = nibbler(&mut b)? as i64;
        let width = bit_field_width(max_symbol - min_symbol);
        if width == 0 && expected > MAX_UNIFORM_RUN {
            return err("a JT bitlength codetext of zero width runs too long");
        }
        while (out.len() as i64) < expected {
            let v = b.u(width)? as i64;
            out.push((v + min_symbol) as f64);
        }
    } else {
        let mean = nibbler(&mut b)? as i64;
        let mut cur_width: i64 = 0;
        let mut i: i64 = 0;
        while i < expected {
            let mut delta: i64;
            loop {
                delta = b.i(4)?;
                cur_width += delta;
                if delta != -8 && delta != 7 {
                    break;
                }
            }
            let run = b.u(4)? as i64;
            for _ in 0..run {
                let v = b.i(cur_width)?;
                out.push((v + mean) as f64);
            }
            i += run;
        }
    }
    if b.pos != bit_length || out.len() as i64 != expected {
        return err("a JT 10 bitlength codetext did not use all its bits");
    }
    Ok(out)
}

// ---------------------------------------------------------------------------------------------------------------
// The probability tables and the move-to-front codec
// ---------------------------------------------------------------------------------------------------------------

/// The JT 10 probability table (ReadMk3): one table; each entry an escape bit (0, or -2 for out-of-band) and a count.
fn read_mk3(s: &mut CdpSource) -> R<(Vec<Vec<ProbEntry>>, bool)> {
    let mut b = MsbBits::new(s.bytes, s.bytes.len() as i64 * 8);
    b.pos = s.pos as i64 * 8;
    let count = b.u(16)? as i64;
    let occurrence_bits = b.u(6)? as i64;
    let value_bits = b.u(7)? as i64;
    let min_value = b.i(32)?;
    let mut table: Vec<ProbEntry> = Vec::new();
    let mut has_out_of_band = false;
    for _ in 0..count {
        let symbol = if b.u(1)? == 0 { 0.0 } else { -2.0 };
        if symbol == -2.0 {
            has_out_of_band = true;
        }
        let occurrence = b.u(occurrence_bits)? as f64;
        let value = (b.u(value_bits)? as i64 + min_value) as f64;
        table.push(ProbEntry { symbol, occurrence, value, next_context: 0.0 });
    }
    s.pos = ((b.pos + 7) / 8) as usize;
    Ok((vec![table], has_out_of_band))
}

/// The JT 9 probability table (ReadMk2): one table, entries with no next context.
fn read_mk2(s: &mut CdpSource) -> R<Vec<Vec<ProbEntry>>> {
    let mut b = MsbBits::new(s.bytes, s.bytes.len() as i64 * 8);
    b.pos = s.pos as i64 * 8;
    let count = b.u(16)? as i64;
    let symbol_bits = b.u(6)? as i64;
    let occurrence_bits = b.u(6)? as i64;
    let value_bits = b.u(6)? as i64;
    let min_value = b.i(32)?;
    let mut table: Vec<ProbEntry> = Vec::new();
    for _ in 0..count {
        let symbol = b.u(symbol_bits)? as f64 - 2.0;
        let occurrence = b.u(occurrence_bits)? as f64;
        let value = (b.u(value_bits)? as i64 + min_value) as f64;
        table.push(ProbEntry { symbol, occurrence, value, next_context: 0.0 });
    }
    s.pos = ((b.pos + 7) / 8) as usize;
    Ok(vec![table])
}

/// Move-to-front (MoveToFront): -1 takes the next value and puts it first, else an entry of the window.
pub fn move_to_front(values: &[f64], offsets: &[f64]) -> R<Vec<f64>> {
    let mut window: Vec<f64> = Vec::new();
    let mut out: Vec<f64> = Vec::new();
    let mut vi = 0usize;
    for &o in offsets {
        if o == -1.0 {
            if vi >= values.len() {
                return err("a JT move-to-front codec ran out of values");
            }
            let v = values[vi];
            vi += 1;
            window.insert(0, v);
            if window.len() > 16 {
                window.pop();
            }
            out.push(v);
        } else {
            if o < 0.0 || o >= window.len() as f64 {
                return err("a JT move-to-front offset outside its window");
            }
            let idx = o as usize;
            let v = window.remove(idx);
            window.insert(0, v);
            out.push(v);
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------------------------------------------------------
// The compressed data packets (CDP2 for JT 9, CDP3 for JT 10)
// ---------------------------------------------------------------------------------------------------------------

/// One compressed data packet of 32-bit integers (readCdp in the TypeScript).
pub fn read_cdp(s: &mut CdpSource, major: u8, depth: u32) -> R<Vec<f64>> {
    if depth > MAX_CDP_DEPTH {
        return err("a JT topology packet nests too deep");
    }
    let value_count = take_i32(s)?;
    if value_count <= 0 {
        return Ok(Vec::new());
    }
    let codec = take_u8(s)?;
    let allowed: &[i64] = if major == 9 {
        &[CDP_NULL, CDP_BITLENGTH, CDP_ARITHMETIC, CDP_CHOPPER]
    } else {
        &[CDP_NULL, CDP_BITLENGTH, CDP_ARITHMETIC, CDP_CHOPPER, CDP_MOVE_TO_FRONT]
    };
    if !allowed.contains(&codec) {
        return Err(format!("the JT {major} codec type {codec} is not read"));
    }
    if codec == CDP_CHOPPER {
        let chop_bits = take_u8(s)?;
        if major == 9 && chop_bits == 0 {
            return read_cdp(s, major, depth + 1);
        }
        let value_bias = take_i32(s)?;
        let value_span_bits = take_u8(s)?;
        let msb = read_cdp(s, major, depth + 1)?;
        let lsb = read_cdp(s, major, depth + 1)?;
        // JS shifts take their count modulo 32, and a missing lsb reads as zero
        let sh = ((value_span_bits - chop_bits) & 31) as u32;
        let out: Vec<f64> = msb
            .iter()
            .enumerate()
            .map(|(i, &m)| {
                let l = lsb.get(i).map(|&x| to_int32(x)).unwrap_or(0);
                ((l | to_int32(m).wrapping_shl(sh)) as f64) + value_bias as f64
            })
            .collect();
        return Ok(out);
    }
    if codec == CDP_MOVE_TO_FRONT {
        let values = read_cdp(s, major, depth + 1)?;
        let offsets = read_cdp(s, major, depth + 1)?;
        return move_to_front(&values, &offsets);
    }
    if codec == CDP_NULL {
        let count = take_i32(s)? / 4;
        let mut out: Vec<f64> = Vec::new();
        for _ in 0..count {
            out.push(take_i32(s)? as f64);
        }
        return Ok(out);
    }
    let code_text_length = take_i32(s)?;
    // Math.ceil of a negative length: from -31 to -1 it is -0, which is not below zero
    let words = (code_text_length as f64 / 32.0).ceil();
    if words < 0.0 || (s.pos as f64) + words * 4.0 > s.bytes.len() as f64 {
        return err("a JT topology codetext past its segment");
    }
    let words = words as usize;
    // The codetext words are little-endian in the file: their bits run from the top of each word.
    let mut code_text = vec![0u8; words * 4];
    for i in 0..words {
        for b in 0..4 {
            code_text[i * 4 + b] = s.bytes[s.pos + i * 4 + 3 - b];
        }
    }
    s.pos += words * 4;
    let mut tables: Vec<Vec<ProbEntry>> = Vec::new();
    let mut oob: Vec<f64> = Vec::new();
    if codec == CDP_ARITHMETIC {
        if major == 9 {
            tables = read_mk2(s)?;
            oob = read_cdp(s, major, depth + 1)?;
        } else {
            let (t, has_oob) = read_mk3(s)?;
            tables = t;
            if has_oob {
                oob = read_cdp(s, major, depth + 1)?;
            }
        }
        if code_text_length == 0 && oob.len() as i64 == value_count {
            return Ok(oob);
        }
    }
    let symbols = if codec == CDP_BITLENGTH {
        if major == 9 {
            decode_bitlength2(&code_text, code_text_length, value_count)?
        } else {
            decode_bitlength3(&code_text, code_text_length, value_count)?
        }
    } else {
        let mut bits = CodeTextBits::new(&code_text, code_text_length)?;
        arithmetic_symbols(&tables, &mut bits, &oob, value_count, value_count)?
    };
    if symbols.len() as i64 != value_count {
        return Err(format!("a JT 9 codetext gave {} values, not {}", symbols.len(), value_count));
    }
    Ok(symbols)
}

/// A list of values as the reference reads them with a predictor (readVec).
pub fn read_vec(s: &mut CdpSource, predictor: Predictor, major: u8) -> R<Vec<f64>> {
    let residuals = read_cdp(s, major, 0)?;
    Ok(unpack_residuals(&residuals, predictor))
}

// ---------------------------------------------------------------------------------------------------------------
// The dual vertex-face mesh
// ---------------------------------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
pub struct VtxRec {
    pub c_val: i64,
    pub i_vfi: i64,
    pub grp: i64,
    pub flags: i64,
}

#[derive(Clone, Copy, Debug)]
pub struct FaceRec {
    pub c_deg: i64,
    pub c_empty: i64,
    pub i_fvi: i64,
}

/// A JS array of slots: from index 0 the elements (HOLE where never set), and a negative index is a property kept apart.
#[derive(Default)]
struct Slots {
    elems: Vec<i32>,
    neg: HashMap<i64, i32>,
}

impl Slots {
    fn len(&self) -> i64 {
        self.elems.len() as i64
    }

    fn get(&self, idx: i64) -> i32 {
        if idx < 0 {
            self.neg.get(&idx).copied().unwrap_or(HOLE)
        } else {
            self.elems.get(idx as usize).copied().unwrap_or(HOLE)
        }
    }

    fn set(&mut self, idx: i64, v: i32) -> R<()> {
        if idx < 0 {
            self.neg.insert(idx, v);
            return Ok(());
        }
        if idx >= MAX_MESH_SLOTS {
            return err("a JT topology writes past its slots");
        }
        let i = idx as usize;
        if i >= self.elems.len() {
            self.elems.resize(i + 1, HOLE);
        }
        self.elems[i] = v;
        Ok(())
    }
}

#[derive(Default)]
pub struct DualVfMesh {
    pub vtx: Vec<VtxRec>,
    pub face: Vec<FaceRec>,
    vf: Slots,
    fv: Slots,
    slots: i64,
}

impl DualVfMesh {
    fn reserve(&mut self, n: i64) -> R<()> {
        if n > MAX_RECORD_SLOTS || self.slots + n > MAX_MESH_SLOTS {
            return err("a JT topology asks for too many slots");
        }
        self.slots += n;
        Ok(())
    }

    fn vtx_rec(&self, v: i64) -> R<VtxRec> {
        if v < 0 || v as usize >= self.vtx.len() {
            return err("a JT topology reads a vertex that is not there");
        }
        Ok(self.vtx[v as usize])
    }

    fn face_rec(&self, f: i64) -> R<FaceRec> {
        if f < 0 || f as usize >= self.face.len() {
            return err("a JT topology reads a face that is not there");
        }
        Ok(self.face[f as usize])
    }

    pub fn new_vtx(&mut self, valence: i64) -> R<i64> {
        let id = self.vtx.len() as i64;
        self.vtx.push(VtxRec { c_val: 0, i_vfi: -1, grp: -1, flags: 0 });
        if valence != 0 {
            self.reserve(valence)?;
            let i_vfi = self.vf.len();
            let r = &mut self.vtx[id as usize];
            r.c_val = valence;
            r.i_vfi = i_vfi;
            for _ in 0..valence {
                self.vf.elems.push(-1);
            }
        }
        Ok(id)
    }

    pub fn new_face(&mut self, c_deg: i64) -> R<i64> {
        self.reserve(c_deg)?;
        let id = self.face.len() as i64;
        let i_fvi = self.fv.len();
        self.face.push(FaceRec { c_deg, c_empty: c_deg, i_fvi });
        for _ in 0..c_deg {
            self.fv.elems.push(-1);
        }
        Ok(id)
    }

    pub fn valence(&self, v: i64) -> R<i64> {
        Ok(self.vtx_rec(v)?.c_val)
    }

    pub fn degree(&self, f: i64) -> R<i64> {
        Ok(self.face_rec(f)?.c_deg)
    }

    pub fn is_valid_face(&self, f: i64) -> bool {
        f >= 0 && (f as usize) < self.face.len() && self.face[f as usize].c_deg != 0
    }

    /// The face in slot s of vertex v (-1 when empty).
    pub fn face_at(&self, v: i64, s: i64) -> R<i64> {
        let r = self.vtx_rec(v)?;
        if r.i_vfi < 0 {
            return Ok(-1);
        }
        let x = self.vf.get(r.i_vfi + s);
        Ok(if x == HOLE { -1 } else { x as i64 })
    }

    /// The vertex in slot s of face f (-1 when empty).
    pub fn vtx_at(&self, f: i64, s: i64) -> R<i64> {
        let r = self.face_rec(f)?;
        let x = self.fv.get(r.i_fvi + s);
        Ok(if x == HOLE { -1 } else { x as i64 })
    }

    pub fn set_vtx_face(&mut self, v: i64, s: i64, f: i64) -> R<()> {
        let r = self.vtx_rec(v)?;
        self.vf.set(r.i_vfi + s, f as i32)
    }

    pub fn set_face_vtx(&mut self, f: i64, s: i64, v: i64) -> R<()> {
        let r = self.face_rec(f)?;
        let idx = r.i_fvi + s;
        if idx >= MAX_MESH_SLOTS {
            return err("a JT topology writes past its slots");
        }
        let cur = self.fv.get(idx);
        if cur == HOLE || cur as i64 != v {
            self.face[f as usize].c_empty -= 1;
        }
        self.fv.set(idx, v as i32)
    }

    pub fn find_vtx_slot(&self, f: i64, target: i64) -> R<i64> {
        let r = self.face_rec(f)?;
        for s in 0..r.c_deg {
            let x = self.fv.get(r.i_fvi + s);
            if x != HOLE && x as i64 == target {
                return Ok(s);
            }
        }
        Ok(-1)
    }

    pub fn find_face_slot(&self, v: i64, target: i64) -> R<i64> {
        let r = self.vtx_rec(v)?;
        for s in 0..r.c_val {
            let x = self.vf.get(r.i_vfi + s);
            if x != HOLE && x as i64 == target {
                return Ok(s);
            }
        }
        Ok(-1)
    }

    pub fn empty_slots(&self, f: i64) -> R<i64> {
        Ok(self.face_rec(f)?.c_empty)
    }
}

// ---------------------------------------------------------------------------------------------------------------
// The symbol streams and the mesh decoder
// ---------------------------------------------------------------------------------------------------------------

/// The streams of the topologically compressed rep, as whole numbers.
pub struct Streams {
    pub degrees: Vec<Vec<i64>>,
    pub valences: Vec<i64>,
    pub groups: Vec<i64>,
    pub flags: Vec<i64>,
    pub masks30: Vec<Vec<i64>>,
    pub masks30_next: Vec<i64>,
    pub masks4: Vec<i64>,
    pub high_masks: Vec<i64>,
    pub split_faces: Vec<i64>,
    pub split_positions: Vec<i64>,
}

/// Each symbol checked as the TypeScript checks it (a whole number of modest size), then made whole.
fn whole(list: &[f64]) -> R<Vec<i64>> {
    let mut out = Vec::with_capacity(list.len());
    for &x in list {
        if !x.is_finite() || x.fract() != 0.0 || x.abs() > MAX_SYMBOL {
            return err("a JT topology symbol is not a whole number of a sane size");
        }
        out.push(x as i64);
    }
    Ok(out)
}

struct MeshDecoder {
    t: Streams,
    mesh: DualVfMesh,
    active: Vec<i64>,
    removed: HashSet<i64>,
    i_deg: [usize; 8],
    i_mask: [usize; 8],
    i_val: usize,
    i_grp: usize,
    i_flag: usize,
    i_high: usize,
    i_split_face: usize,
    i_split_pos: usize,
}

/// Popcount of a 64-bit mask given as a BigInt in the TypeScript: only the set bits of a positive mask count.
fn popcount(m: i128) -> i64 {
    if m > 0 {
        m.count_ones() as i64
    } else {
        0
    }
}

impl MeshDecoder {
    fn new(t: Streams) -> MeshDecoder {
        MeshDecoder {
            t,
            mesh: DualVfMesh::default(),
            active: Vec::new(),
            removed: HashSet::new(),
            i_deg: [0; 8],
            i_mask: [0; 8],
            i_val: 0,
            i_grp: 0,
            i_flag: 0,
            i_high: 0,
            i_split_face: 0,
            i_split_pos: 0,
        }
    }

    fn next_val(&mut self) -> i64 {
        if self.i_val < self.t.valences.len() {
            self.i_val += 1;
            self.t.valences[self.i_val - 1]
        } else {
            -1
        }
    }

    fn next_grp(&mut self) -> i64 {
        if self.i_grp < self.t.groups.len() {
            self.i_grp += 1;
            self.t.groups[self.i_grp - 1]
        } else {
            -1
        }
    }

    fn next_flag(&mut self) -> i64 {
        if self.i_flag < self.t.flags.len() {
            self.i_flag += 1;
            self.t.flags[self.i_flag - 1]
        } else {
            0
        }
    }

    fn next_deg(&mut self, ctx: usize) -> i64 {
        let list = &self.t.degrees[ctx];
        if self.i_deg[ctx] < list.len() {
            self.i_deg[ctx] += 1;
            list[self.i_deg[ctx] - 1]
        } else {
            -1
        }
    }

    /// The 128-bit attribute mask of a face of degree 2 to 64 (its low 30 bits, then the next 30, then the last 4 for
    /// context 7): a BigInt in the TypeScript, so the same bits here.
    fn next_mask(&mut self, ctx: usize) -> i128 {
        let pos = self.i_mask[ctx];
        self.i_mask[ctx] += 1;
        let mut m = self.t.masks30[ctx].get(pos).copied().unwrap_or(0) as i128;
        if ctx == 7 {
            m |= (self.t.masks30_next.get(pos).copied().unwrap_or(0) as i128) << 30;
            m |= (self.t.masks4.get(pos).copied().unwrap_or(0) as i128) << 60;
        }
        m
    }

    /// The words of a face mask above degree 64, or none when they are used up.
    fn next_high_mask(&mut self, c_deg: i64) -> Vec<i64> {
        let n_words = (c_deg + 31) / 32;
        if self.i_high >= self.t.high_masks.len() {
            return Vec::new();
        }
        let end = (self.i_high as i64 + n_words).min(self.t.high_masks.len() as i64) as usize;
        let words = self.t.high_masks[self.i_high..end].to_vec();
        self.i_high += n_words as usize;
        words
    }

    fn next_split_face(&mut self) -> i64 {
        if self.i_split_face < self.t.split_faces.len() {
            self.i_split_face += 1;
            self.t.split_faces[self.i_split_face - 1]
        } else {
            -1
        }
    }

    fn next_split_pos(&mut self) -> i64 {
        if self.i_split_pos < self.t.split_positions.len() {
            self.i_split_pos += 1;
            self.t.split_positions[self.i_split_pos - 1]
        } else {
            -1
        }
    }

    /// The context of a vertex's next face degree, from the faces already known around it.
    fn face_context(&self, v: i64) -> R<usize> {
        let c_val = self.mesh.valence(v)?;
        let mut n_known: i64 = 0;
        let mut total: i64 = 0;
        for i in 0..c_val {
            let f = self.mesh.face_at(v, i)?;
            if self.mesh.is_valid_face(f) {
                n_known += 1;
                total += self.mesh.degree(f)?;
            }
        }
        Ok(if c_val == 3 {
            if total < n_known * 6 {
                0
            } else if total == n_known * 6 {
                1
            } else {
                2
            }
        } else if c_val == 4 {
            if total < n_known * 4 {
                3
            } else if total == n_known * 4 {
                4
            } else {
                5
            }
        } else if c_val == 5 {
            6
        } else {
            7
        })
    }

    fn io_vtx(&mut self) -> R<i64> {
        let e_sym = self.next_val();
        if e_sym <= -1 {
            return Ok(-1);
        }
        let v = self.mesh.new_vtx(e_sym)?;
        let grp = self.next_grp();
        self.mesh.vtx[v as usize].grp = grp;
        let flags = self.next_flag();
        self.mesh.vtx[v as usize].flags = flags;
        Ok(v)
    }

    fn io_face(&mut self, v: i64) -> R<i64> {
        let ctx = self.face_context(v)?;
        let e_sym = self.next_deg(ctx);
        if e_sym < 0 {
            return err("a JT topology ran out of face degrees");
        }
        if e_sym == 0 {
            return Ok(-1);
        }
        let c_deg = e_sym;
        let mut n_attrs: i64 = 0;
        if c_deg <= 64 {
            let ctx = (c_deg - 2).max(0).min(7) as usize;
            n_attrs = popcount(self.next_mask(ctx));
        } else {
            let words = self.next_high_mask(c_deg);
            for i in 0..c_deg {
                let w = words.get((i >> 5) as usize).copied().unwrap_or(0) as u32;
                if (w >> ((i & 31) as u32)) & 1 == 1 {
                    n_attrs += 1;
                }
            }
        }
        if n_attrs > c_deg {
            return err("a JT topology face with more attributes than vertices");
        }
        self.mesh.new_face(c_deg)
    }

    fn io_split_face(&mut self) -> R<i64> {
        let e_sym = self.next_split_face();
        if e_sym < -1 {
            return err("a JT topology split face symbol is invalid");
        }
        if e_sym <= -1 {
            return Ok(-1);
        }
        let c_len = self.active.len() as i64;
        if e_sym <= 0 || e_sym > c_len {
            return err("a JT topology split face is outside the active faces");
        }
        Ok(self.active[(c_len - e_sym) as usize])
    }

    fn io_split_pos(&mut self) -> R<i64> {
        let e_sym = self.next_split_pos();
        if e_sym < -1 {
            return err("a JT topology split position is invalid");
        }
        Ok(if e_sym > -1 { e_sym } else { -1 })
    }

    fn activate_f(&mut self, v: i64, slot: i64) -> R<i64> {
        let f = self.io_face(v)?;
        if f >= 0 {
            self.mesh.set_vtx_face(v, slot, f)?;
            self.mesh.set_face_vtx(f, 0, v)?;
            self.active.push(f);
            return Ok(f);
        }
        if f == -1 {
            let g = self.io_split_face()?;
            let j_f_slot = self.io_split_pos()?;
            if g < 0 {
                return err("a JT topology split with no face");
            }
            self.mesh.set_vtx_face(v, slot, g)?;
            self.add_vtx_to_face(v, slot, g, j_f_slot)?;
            return Ok(g);
        }
        Ok(f)
    }

    fn activate_v(&mut self, f: i64, slot: i64) -> R<i64> {
        let v = self.io_vtx()?;
        if v < 0 {
            return err("a JT topology ran out of vertex valences");
        }
        self.mesh.set_vtx_face(v, 0, f)?;
        self.add_vtx_to_face(v, 0, f, slot)?;
        Ok(v)
    }

    fn complete_v(&mut self, f: i64) -> R<()> {
        let mut j = self.mesh.find_vtx_slot(f, -1)?;
        while j != -1 {
            let v = self.activate_v(f, j)?;
            if self.mesh.vtx_at(f, j)? != v || self.mesh.face_at(v, 0)? != f {
                return err("a JT topology found an invalid vertex-face pair");
            }
            self.complete_f(v, j)?;
            j = self.mesh.find_vtx_slot(f, -1)?;
        }
        Ok(())
    }

    fn complete_f(&mut self, v: i64, slot: i64) -> R<()> {
        let c_val = self.mesh.valence(v)?;
        let mut vp = self.mesh.face_at(v, 0)?;
        let mut jp = slot;
        let mut i: i64 = 1;
        loop {
            let vn = self.mesh.face_at(v, i)?;
            if vn == -1 {
                break;
            }
            jp = dec_mod(jp, self.mesh.degree(vp)?);
            let v2 = self.mesh.vtx_at(vp, jp)?;
            if v2 == -1 {
                break;
            }
            let mut jn = self.mesh.find_vtx_slot(vn, v2)?;
            if jn <= -1 {
                return err(&format!("a JT topology found an illegal slot index: {jn}"));
            }
            jn = dec_mod(jn, self.mesh.degree(vn)?);
            self.add_vtx_to_face(v, i, vn, jn)?;
            vp = vn;
            jp = jn;
            i += 1;
            if i >= c_val {
                return Ok(());
            }
        }
        let ilast0 = i;
        vp = self.mesh.face_at(v, 0)?;
        jp = slot;
        i = self.mesh.valence(v)? - 1;
        loop {
            let vn = self.mesh.face_at(v, i)?;
            if vn == -1 {
                break;
            }
            jp = inc_mod(jp, self.mesh.degree(vp)?);
            let v2 = self.mesh.vtx_at(vp, jp)?;
            if v2 == -1 {
                break;
            }
            let mut jn = self.mesh.find_vtx_slot(vn, v2)?;
            if jn <= -1 {
                return err(&format!("a JT topology found an illegal slot index: {jn}"));
            }
            jn = inc_mod(jn, self.mesh.degree(vn)?);
            self.add_vtx_to_face(v, i, vn, jn)?;
            vp = vn;
            jp = jn;
            i -= 1;
            if i < ilast0 {
                return Ok(());
            }
        }
        let mut ilast = ilast0;
        while ilast <= i {
            let f = self.activate_f(v, ilast)?;
            if f < -1 {
                return err(&format!("a JT topology found an illegal face index: {f}"));
            }
            ilast += 1;
        }
        Ok(())
    }

    /// Adds vertex v to face f at its slot `face_slot`, and fills the vertex's neighbouring face slots.
    fn add_vtx_to_face(&mut self, v: i64, j_f_slot: i64, f: i64, face_slot: i64) -> R<()> {
        let m = &mut self.mesh;
        let mut cw = face_slot;
        let mut ccw = face_slot;
        ccw = inc_mod(ccw, m.degree(f)?);
        cw = dec_mod(cw, m.degree(f)?);
        m.set_face_vtx(f, face_slot, v)?;
        let fp = m.vtx_at(f, cw)?;
        if fp != -1 {
            let mut ip = m.find_face_slot(fp, f)?;
            let mut slot_ccw = j_f_slot;
            slot_ccw = inc_mod(slot_ccw, m.valence(v)?);
            if m.face_at(v, slot_ccw)? == -1 {
                ip = dec_mod(ip, m.valence(fp)?);
                let x = m.face_at(fp, ip)?;
                m.set_vtx_face(v, slot_ccw, x)?;
            }
        }
        let fn_ = m.vtx_at(f, ccw)?;
        if fn_ != -1 {
            let mut in_val = m.find_face_slot(fn_, f)?;
            let mut slot_cw = j_f_slot;
            slot_cw = dec_mod(slot_cw, m.valence(v)?);
            if m.face_at(v, slot_cw)? == -1 {
                in_val = inc_mod(in_val, m.valence(fn_)?);
                let x = m.face_at(fn_, in_val)?;
                m.set_vtx_face(v, slot_cw, x)?;
            }
        }
        Ok(())
    }

    /// The next active face to complete: the one with fewest empty slots among the last 16 active faces.
    fn next_active_face(&mut self) -> R<i64> {
        while !self.active.is_empty() && self.removed.contains(self.active.last().unwrap()) {
            self.active.pop();
        }
        let mut best: i64 = -1;
        let mut lowest: i64 = 9999999;
        let mut i = self.active.len() as i64 - 1;
        while i >= 0.max(self.active.len() as i64 - 16) {
            let f = self.active[i as usize];
            if self.removed.contains(&f) {
                self.active.remove(i as usize);
                i -= 1;
                continue;
            }
            let e = self.mesh.empty_slots(f)?;
            if e < lowest {
                lowest = e;
                best = f;
            }
            i -= 1;
        }
        Ok(best)
    }

    fn run_component(&mut self) -> R<bool> {
        let v = self.io_vtx()?;
        if v == -1 {
            return Ok(false);
        }
        let c_val = self.mesh.valence(v)?;
        for i in 0..c_val {
            self.activate_f(v, i)?;
        }
        loop {
            let f = self.next_active_face()?;
            if f == -1 {
                break;
            }
            self.complete_v(f)?;
            self.removed.insert(f);
        }
        Ok(true)
    }

    /// Decodes every component, then checks that each stream was used up.
    fn run(mut self) -> R<DualVfMesh> {
        while self.run_component()? {}
        if self.i_val != self.t.valences.len() || self.i_grp != self.t.groups.len() || self.i_flag != self.t.flags.len() {
            return err("a JT topology left vertex symbols unread");
        }
        for c in 0..8 {
            if self.i_deg[c] != self.t.degrees[c].len() {
                return err("a JT topology left face-degree symbols unread");
            }
            if self.i_mask[c] != self.t.masks30[c].len() {
                return err("a JT topology left attribute-mask symbols unread");
            }
        }
        if self.i_high != self.t.high_masks.len() {
            return err("a JT topology left high-degree masks unread");
        }
        if self.i_split_face != self.t.split_faces.len() || self.i_split_pos != self.t.split_positions.len() {
            return err("a JT topology left split symbols unread");
        }
        Ok(self.mesh)
    }
}

fn dec_mod(val: i64, n: i64) -> i64 {
    if val == 0 {
        n - 1
    } else {
        val - 1
    }
}

fn inc_mod(val: i64, n: i64) -> i64 {
    if val == n - 1 {
        0
    } else {
        val + 1
    }
}

/// The polygons of a topologically compressed rep (decodeTopology): the rings of coordinate indices, and the number
/// of coordinates the topology uses.
pub fn decode_topology(t: &TopoStreamsF64) -> R<(Vec<Vec<i64>>, i64)> {
    let streams = Streams {
        degrees: t.degrees.iter().map(|l| whole(l)).collect::<R<Vec<_>>>()?,
        valences: whole(&t.valences)?,
        groups: whole(&t.groups)?,
        flags: whole(&t.flags)?,
        masks30: t.masks30.iter().map(|l| whole(l)).collect::<R<Vec<_>>>()?,
        masks30_next: whole(&t.masks30_next)?,
        masks4: whole(&t.masks4)?,
        high_masks: whole(&t.high_masks)?,
        split_faces: whole(&t.split_faces)?,
        split_positions: whole(&t.split_positions)?,
    };
    let mesh = MeshDecoder::new(streams).run()?;
    let mut rings: Vec<Vec<i64>> = Vec::new();
    for v in 0..mesh.vtx.len() as i64 {
        if mesh.vtx[v as usize].grp < 0 {
            continue;
        }
        let mut ring: Vec<i64> = Vec::new();
        for s in 0..mesh.valence(v)? {
            let f = mesh.face_at(v, s)?;
            if f < 0 {
                return err("a JT topology face with an empty corner");
            }
            ring.push(f);
        }
        rings.push(ring);
    }
    Ok((rings, mesh.face.len() as i64))
}

/// The topology's streams as the reader gives them (before the whole-number check).
pub struct TopoStreamsF64 {
    pub degrees: Vec<Vec<f64>>,
    pub valences: Vec<f64>,
    pub groups: Vec<f64>,
    pub flags: Vec<f64>,
    pub masks30: Vec<Vec<f64>>,
    pub masks30_next: Vec<f64>,
    pub masks4: Vec<f64>,
    pub high_masks: Vec<f64>,
    pub split_faces: Vec<f64>,
    pub split_positions: Vec<f64>,
}

// ---------------------------------------------------------------------------------------------------------------
// The vertex records and the rep
// ---------------------------------------------------------------------------------------------------------------

/// The dequantised value of a code, from the range (13.2.1): code over 2^bits - 1 scaled, from the minimum.
pub fn dequantize_code(code: f64, min: f64, max: f64, bits: i64) -> f64 {
    let top = if bits < 32 { 2f64.powi(bits as i32) - 1.0 } else { 4294967295.0 };
    let range = max - min;
    if range == 0.0 || top == 0.0 {
        min
    } else {
        (code * range) / top + min
    }
}

/// A quantiser: its min, max and bits (readUniform).
fn read_uniform(s: &mut CdpSource) -> R<(f64, f64, i64)> {
    if s.pos + 9 > s.bytes.len() {
        return err("a JT quantiser past its segment");
    }
    let b = &s.bytes[s.pos..s.pos + 9];
    let min = f32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64;
    let max = f32::from_le_bytes([b[4], b[5], b[6], b[7]]) as f64;
    let bits = b[8] as i64;
    s.pos += 9;
    if bits > 32 {
        return err("a JT quantiser of more than 32 bits");
    }
    Ok((min, max, bits))
}

/// The coordinate array of the vertex records: x, y, z per vertex, flattened (ReadV9 for JT 9, ReadV10 for JT 10).
fn read_coordinates(s: &mut CdpSource, major: u8) -> R<Vec<f64>> {
    let unique = take_i32(s)?;
    take_u8(s)?; // the number of components
    let q = [read_uniform(s)?, read_uniform(s)?, read_uniform(s)?];
    let bits = q[0].2;
    if q[1].2 != bits || q[2].2 != bits {
        return err("a JT topology with a quantiser of different bits per axis");
    }
    let mut axes: Vec<Vec<f64>> = Vec::new();
    if bits == 0 {
        if major == 9 {
            // Unquantised, JT 9: each component is its exponents and mantissae, an IEEE float rebuilt from them.
            for _ in 0..3 {
                let exps = read_vec(s, Predictor::Lag1, 9)?;
                let mants = read_vec(s, Predictor::Lag1, 9)?;
                let axis: Vec<f64> = exps
                    .iter()
                    .enumerate()
                    .map(|(j, &e)| {
                        let m = mants.get(j).map(|&x| to_int32(x)).unwrap_or(0);
                        let w = to_int32(e).wrapping_shl(23) | m;
                        f32::from_bits(w as u32) as f64
                    })
                    .collect();
                axes.push(axis);
            }
        } else {
            // Unquantised, JT 10: each component is a list of 32-bit patterns, read as floats.
            for _ in 0..3 {
                let words = read_vec(s, Predictor::Lag1, 10)?;
                let axis: Vec<f64> = words.iter().map(|&w| f32::from_bits(to_int32(w) as u32) as f64).collect();
                axes.push(axis);
            }
        }
    } else {
        for c in 0..3 {
            let codes = read_vec(s, Predictor::Lag1, major)?;
            let (min, max) = (q[c].0, q[c].1);
            let axis: Vec<f64> = codes
                .iter()
                .map(|&code| dequantize_code(to_uint32(code) as f64, min, max, bits))
                .collect();
            axes.push(axis);
        }
    }
    if axes[0].len() as i64 != unique || axes[1].len() as i64 != unique || axes[2].len() as i64 != unique {
        return err("a JT topology whose coordinate count is not its stated one");
    }
    let mut out: Vec<f64> = Vec::with_capacity(unique as usize * 3);
    for i in 0..unique as usize {
        out.push(axes[0][i]);
        out.push(axes[1][i]);
        out.push(axes[2][i]);
    }
    take_u32(s)?;
    Ok(out)
}

/// The rep of a topologically compressed Tri-Strip LOD, from the position after its version (Figure 89).
pub fn read_topo_rep(s: &mut CdpSource, major: u8) -> R<(Vec<Vec<i64>>, Vec<f64>)> {
    let mut degrees: Vec<Vec<f64>> = Vec::with_capacity(8);
    for _ in 0..8 {
        degrees.push(read_vec(s, Predictor::Null, major)?);
    }
    let valences = read_vec(s, Predictor::Null, major)?;
    let groups = read_vec(s, Predictor::Null, major)?;
    let flags = read_vec(s, Predictor::Lag1, major)?;
    let mut masks30: Vec<Vec<f64>> = Vec::with_capacity(8);
    for _ in 0..8 {
        masks30.push(read_vec(s, Predictor::Null, major)?);
    }
    let masks30_next = read_vec(s, Predictor::Null, major)?;
    let masks4 = if major == 9 { read_vec(s, Predictor::Null, major)? } else { Vec::new() };
    let n_high = take_i32(s)?;
    let mut high_masks: Vec<f64> = Vec::new();
    for _ in 0..n_high {
        high_masks.push(take_u32(s)? as f64);
    }
    let split_faces = read_vec(s, Predictor::Lag1, major)?;
    let split_positions = read_vec(s, Predictor::Null, major)?;
    take_u32(s)?; // the composite hash of the topology (Annex C), not checked here
    // The vertex records: bindings, the quantisation parameters of the other attributes, then the coordinates.
    let bindings = read_u64(s)?;
    s.pos += 4; // bits per vertex, normal bits factor, texture bits, colour bits
    let num_topological_vertices = take_i32(s)?;
    if num_topological_vertices <= 0 {
        return err("a JT topology with no topological vertices");
    }
    take_i32(s)?; // the number of vertex attributes
    if (bindings >> 1) & 7 == 0 {
        return err("a JT topology with no vertex coordinates");
    }
    let positions = read_coordinates(s, major)?;
    let streams = TopoStreamsF64 {
        degrees,
        valences,
        groups,
        flags,
        masks30,
        masks30_next,
        masks4,
        high_masks,
        split_faces,
        split_positions,
    };
    let (rings, vertex_count) = decode_topology(&streams)?;
    if vertex_count != num_topological_vertices || positions.len() as i64 != 3 * num_topological_vertices {
        return err("a JT topology whose vertex count is not its coordinate count");
    }
    Ok((rings, positions))
}

/// The triangles of a JT 9 or JT 10 Tri-Strip Set Shape LOD whose mesh is topologically compressed: x, y, z for each
/// of a triangle's three corners, in the shape's own coordinates. Polygons are fanned into triangles.
pub fn read_topo_mesh(data: &[u8], major: u8) -> R<Vec<[f64; 9]>> {
    let mut s = CdpSource { bytes: data, pos: 0 };
    if major == 9 {
        s.pos += 2; // the base shape LOD's version (I16 in JT 9)
        s.pos += 2; // the vertex shape LOD's version
        read_u64(&mut s)?; // its vertex bindings
    } else {
        s.pos += 1; // the base shape LOD's version (U8 in JT 10)
        s.pos += 1; // the vertex shape LOD's version
        read_u64(&mut s)?;
        take_i32(&mut s)?; // the header's length
        s.pos += 16; // the header's type GUID
        s.pos += 1; // its base type
        take_i32(&mut s)?; // its object id
    }
    s.pos += if major == 9 { 2 } else { 1 }; // the topo LOD's version
    take_u32(&mut s)?; // the vertex records' object id
    s.pos += if major == 9 { 2 } else { 1 }; // the topologically compressed LOD's version number
    let (polygons, positions) = read_topo_rep(&mut s, major)?;
    let mut triangles: Vec<[f64; 9]> = Vec::new();
    for ring in &polygons {
        for &v in ring {
            if 3 * v + 2 >= positions.len() as i64 || v < 0 {
                return err("a JT topology vertex outside its coordinates");
            }
        }
        for j in 1..ring.len() {
            if j + 1 >= ring.len() {
                break;
            }
            let mut tri = [0f64; 9];
            for (k, &v) in [ring[0], ring[j], ring[j + 1]].iter().enumerate() {
                let p = 3 * v as usize;
                tri[3 * k] = positions[p];
                tri[3 * k + 1] = positions[p + 1];
                tri[3 * k + 2] = positions[p + 2];
            }
            triangles.push(tri);
        }
    }
    Ok(triangles)
}

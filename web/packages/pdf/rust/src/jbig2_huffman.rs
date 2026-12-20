//! @rodeo.build/pdf's JBIG2 Huffman tables and bit reader (../src/pdfJbig2Huffman.ts) in Rust, step for step: the
//! standard tables B.1 to B.15, the custom table of a segment of type 53 (B.2), the codes assigned from the prefix
//! lengths (B.3), and the MSB-first reader. Values are f64 as JavaScript's numbers are, and the code assignment keeps
//! JavaScript's 32-bit shifts, so the same bits give the same values, including for damaged tables.

use crate::jbig2::{JErr, R};
use std::collections::HashMap;

fn data_err<T>(msg: impl Into<String>) -> R<T> {
    Err(JErr::Data(msg.into()))
}

/// Bad or cut-short data in a segment (the TypeScript's DataError).
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Value,
    Lower,
    Upper,
    Oob,
}

#[derive(Clone, Copy, Debug)]
pub struct Line {
    pub pref_len: u32,
    pub range_len: u32,
    pub range_low: f64,
    pub kind: Kind,
}

/// A code table ready to decode: codes assigned from the prefix lengths (B.3), keyed by (length, code).
pub struct HuffTable {
    lines: Vec<Line>,
    by_code: HashMap<(u32, u64), usize>,
}

/// JavaScript's ToInt32 of a number that is an integer (the values here are).
fn to_i32(x: f64) -> i32 {
    (x as i64) as i32
}

/// The key of a code: its bits as a float, with -0 read as 0 (String(-0) is "0").
fn code_key(code: f64) -> u64 {
    if code == 0.0 {
        0.0f64.to_bits()
    } else {
        code.to_bits()
    }
}

impl HuffTable {
    /// The table of its lines, with codes assigned in the standard's order (B.3). Lines of prefix length 0 are not codes.
    pub fn new(lines: Vec<Line>) -> R<HuffTable> {
        let lines: Vec<Line> = lines.into_iter().filter(|l| l.pref_len > 0).collect();
        let mut len_count: Vec<f64> = Vec::new();
        let mut max_len: u32 = 0;
        for l in &lines {
            let i = l.pref_len as usize;
            if len_count.len() <= i {
                len_count.resize(i + 1, 0.0);
            }
            len_count[i] += 1.0;
            max_len = max_len.max(l.pref_len);
            if l.pref_len > 255 {
                return data_err("a Huffman code is longer than 255 bits");
            }
        }
        // B.3: the first code of each length follows from the codes of the shorter lengths (32-bit shifts, as JavaScript's)
        let mut next: Vec<f64> = vec![0.0; max_len as usize + 1];
        let mut first: f64 = 0.0;
        for len in 1..=max_len as usize {
            let cnt = len_count.get(len - 1).copied().unwrap_or(0.0);
            first = (to_i32(first + cnt).wrapping_shl(1)) as f64;
            next[len] = first;
        }
        let mut by_code = HashMap::new();
        for (i, l) in lines.iter().enumerate() {
            let code = next[l.pref_len as usize];
            next[l.pref_len as usize] += 1.0;
            let key = (l.pref_len, code_key(code));
            if by_code.contains_key(&key) {
                return data_err("a Huffman table has two codes alike");
            }
            by_code.insert(key, i);
        }
        Ok(HuffTable { lines, by_code })
    }

    /// The next value: None for the out-of-band value.
    pub fn decode(&self, r: &mut BitReader) -> R<Option<f64>> {
        let mut code: f64 = 0.0;
        for len in 1..=255u32 {
            code = code * 2.0 + r.bits(1)?;
            if let Some(&i) = self.by_code.get(&(len, code_key(code))) {
                let line = self.lines[i];
                if line.kind == Kind::Oob {
                    return Ok(None);
                }
                let offset = if line.range_len == 0 { 0.0 } else { r.bits(line.range_len)? };
                return Ok(Some(if line.kind == Kind::Lower { line.range_low - offset } else { line.range_low + offset }));
            }
        }
        data_err("a Huffman code matches no line of its table")
    }
}

/// The standard tables' (PREFLEN, RANGELEN, RANGELOW) lines and whether the last line is out-of-band, for 1 to 15.
fn standard_rows(n: u32) -> Option<(bool, &'static [(u32, u32, i64)])> {
    Some(match n {
        1 => (false, &[(1, 4, 0), (2, 8, 16), (3, 16, 272), (0, 32, -1), (3, 32, 65808)]),
        2 => (true, &[(1, 0, 0), (2, 0, 1), (3, 0, 2), (4, 3, 3), (5, 6, 11), (0, 32, -1), (6, 32, 75), (6, 0, 0)]),
        3 => (true, &[(8, 8, -256), (1, 0, 0), (2, 0, 1), (3, 0, 2), (4, 3, 3), (5, 6, 11), (8, 32, -257), (7, 32, 75), (6, 0, 0)]),
        4 => (false, &[(1, 0, 1), (2, 0, 2), (3, 0, 3), (4, 3, 4), (5, 6, 12), (0, 32, -1), (5, 32, 76)]),
        5 => (false, &[(7, 8, -255), (1, 0, 1), (2, 0, 2), (3, 0, 3), (4, 3, 4), (5, 6, 12), (7, 32, -256), (6, 32, 76)]),
        6 => (
            false,
            &[(5, 10, -2048), (4, 9, -1024), (4, 8, -512), (4, 7, -256), (5, 6, -128), (5, 5, -64), (4, 5, -32), (2, 7, 0), (3, 7, 128), (3, 8, 256), (4, 9, 512), (4, 10, 1024), (6, 32, -2049), (6, 32, 2048)],
        ),
        7 => (
            false,
            &[(4, 9, -1024), (3, 8, -512), (4, 7, -256), (5, 6, -128), (5, 5, -64), (4, 5, -32), (4, 5, 0), (5, 5, 32), (5, 6, 64), (4, 7, 128), (3, 8, 256), (3, 9, 512), (3, 10, 1024), (5, 32, -1025), (5, 32, 2048)],
        ),
        8 => (
            true,
            &[(8, 3, -15), (9, 1, -7), (8, 1, -5), (9, 0, -3), (7, 0, -2), (4, 0, -1), (2, 1, 0), (5, 0, 2), (6, 0, 3), (3, 4, 4), (6, 1, 20), (4, 4, 22), (4, 5, 38), (5, 6, 70), (5, 7, 134), (6, 7, 262), (7, 8, 390), (6, 10, 646), (9, 32, -16), (9, 32, 1670), (2, 0, 0)],
        ),
        9 => (
            true,
            &[(8, 4, -31), (9, 2, -15), (8, 2, -11), (9, 1, -7), (7, 1, -5), (4, 1, -3), (3, 1, -1), (3, 1, 1), (5, 1, 3), (6, 1, 5), (3, 5, 7), (6, 2, 39), (4, 5, 43), (4, 6, 75), (5, 7, 139), (5, 8, 267), (6, 8, 523), (7, 9, 779), (6, 11, 1291), (9, 32, -32), (9, 32, 3339), (2, 0, 0)],
        ),
        10 => (
            true,
            &[(7, 4, -21), (8, 0, -5), (7, 0, -4), (5, 0, -3), (2, 2, -2), (5, 0, 2), (6, 0, 3), (7, 0, 4), (8, 0, 5), (2, 6, 6), (5, 5, 70), (6, 5, 102), (6, 6, 134), (6, 7, 198), (6, 8, 326), (6, 9, 582), (6, 10, 1094), (7, 11, 2118), (8, 32, -22), (8, 32, 4166), (2, 0, 0)],
        ),
        11 => (
            false,
            &[(1, 0, 1), (2, 1, 2), (4, 0, 4), (4, 1, 5), (5, 1, 7), (5, 2, 9), (6, 2, 13), (7, 2, 17), (7, 3, 21), (7, 4, 29), (7, 5, 45), (7, 6, 77), (0, 32, 0), (7, 32, 141)],
        ),
        12 => (
            false,
            &[(1, 0, 1), (2, 0, 2), (3, 1, 3), (5, 0, 5), (5, 1, 6), (6, 1, 8), (7, 0, 10), (7, 1, 11), (7, 2, 13), (7, 3, 17), (7, 4, 25), (8, 5, 41), (0, 32, 0), (8, 32, 73)],
        ),
        13 => (
            false,
            &[(1, 0, 1), (3, 0, 2), (4, 0, 3), (5, 0, 4), (4, 1, 5), (3, 3, 7), (6, 1, 15), (6, 2, 17), (6, 3, 21), (6, 4, 29), (6, 5, 45), (7, 6, 77), (0, 32, 0), (7, 32, 141)],
        ),
        14 => (false, &[(3, 0, -2), (3, 0, -1), (1, 0, 0), (3, 0, 1), (3, 0, 2), (0, 32, -3), (0, 32, 3)]),
        15 => (
            false,
            &[(7, 4, -24), (6, 2, -8), (5, 1, -4), (4, 0, -2), (3, 0, -1), (1, 0, 0), (3, 0, 1), (4, 0, 2), (5, 1, 3), (6, 2, 5), (7, 4, 9), (7, 32, -25), (7, 32, 25)],
        ),
        _ => return None,
    })
}

/// The lines of a table from its rows: the last one is out-of-band when the table says so; a 32-bit range is a lower
/// range when its low is negative, and an upper range otherwise.
fn lines_of(rows: &[(u32, u32, i64)], oob: bool) -> Vec<Line> {
    rows.iter()
        .enumerate()
        .map(|(i, &(pref_len, range_len, range_low))| {
            let kind = if oob && i == rows.len() - 1 {
                Kind::Oob
            } else if range_len == 32 && range_low < 0 {
                Kind::Lower
            } else if range_len == 32 {
                Kind::Upper
            } else {
                Kind::Value
            };
            Line { pref_len, range_len, range_low: range_low as f64, kind }
        })
        .collect()
}

/// A standard table (1 to 15) as a HuffTable (standardTable in the TypeScript).
pub fn standard_table(n: u32) -> R<HuffTable> {
    match standard_rows(n) {
        Some((oob, rows)) => HuffTable::new(lines_of(rows, oob)),
        None => data_err(format!("there is no standard Huffman table {n}")),
    }
}

/// The MSB-first bits of a segment's data from a byte to the segment's end. Reading past the end is a DataError.
pub struct BitReader<'a> {
    d: &'a [u8],
    pos: usize,
    end: usize,
}

impl<'a> BitReader<'a> {
    pub fn new(d: &'a [u8], start_byte: usize, end: usize) -> BitReader<'a> {
        BitReader { d, pos: start_byte * 8, end }
    }

    /// `n` bits as an unsigned number (n up to 255; the value is a float as the TypeScript's is).
    pub fn bits(&mut self, n: u32) -> R<f64> {
        let mut v: f64 = 0.0;
        for _ in 0..n {
            let byte = self.pos >> 3;
            if byte >= self.end {
                return data_err("a Huffman-coded segment ends in the middle of a code");
            }
            let b = self.d.get(byte).copied().unwrap_or(0) as u32;
            v = v * 2.0 + ((b >> (7 - (self.pos & 7))) & 1) as f64;
            self.pos += 1;
        }
        Ok(v)
    }

    /// A signed 32-bit number, big-endian.
    pub fn int32(&mut self) -> R<f64> {
        let v = self.bits(32)?;
        Ok(if v >= 2147483648.0 { v - 4294967296.0 } else { v })
    }

    /// Skips the bits left in the current byte.
    pub fn align(&mut self) {
        self.pos = (self.pos + 7) & !7;
    }

    pub fn byte_pos(&self) -> usize {
        self.pos >> 3
    }

    pub fn seek_byte(&mut self, byte: usize) {
        self.pos = byte * 8;
    }
}

/// A code table of a table segment (type 53, B.2): its flags, its range, a line per range, then the lower and upper
/// range lines and the out-of-band line when the flags ask for it (parseCustomTable in the TypeScript).
pub fn parse_custom_table(d: &[u8], start: usize, end: usize) -> R<HuffTable> {
    let mut r = BitReader::new(d, start, end);
    let flags = r.bits(8)? as u32;
    let oob = flags & 1 == 1;
    let ps_bits = ((flags >> 1) & 7) + 1;
    let rs_bits = ((flags >> 4) & 7) + 1;
    let low = r.int32()?;
    let high = r.int32()?;
    if low > high {
        return data_err("a Huffman table's range is backwards");
    }
    let mut lines: Vec<Line> = Vec::new();
    let mut cur = low;
    while cur < high {
        let pref_len = r.bits(ps_bits)? as u32;
        let range_len = r.bits(rs_bits)? as u32;
        lines.push(Line { pref_len, range_len, range_low: cur, kind: Kind::Value });
        cur += 2f64.powi(range_len as i32);
        if lines.len() > 100_000 {
            return data_err("a Huffman table has too many lines");
        }
    }
    let pref_low = r.bits(ps_bits)? as u32;
    lines.push(Line { pref_len: pref_low, range_len: 32, range_low: low - 1.0, kind: Kind::Lower });
    let pref_high = r.bits(ps_bits)? as u32;
    lines.push(Line { pref_len: pref_high, range_len: 32, range_low: high, kind: Kind::Upper });
    if oob {
        let pref_oob = r.bits(ps_bits)? as u32;
        lines.push(Line { pref_len: pref_oob, range_len: 0, range_low: 0.0, kind: Kind::Oob });
    }
    HuffTable::new(lines)
}

/// A table of (PREFLEN, RANGELEN 0, value) lines: each value is its own code (valueTable in the TypeScript).
pub fn value_table(pref_lens: &[u32]) -> R<HuffTable> {
    HuffTable::new(
        pref_lens
            .iter()
            .enumerate()
            .map(|(i, &pref_len)| Line { pref_len, range_len: 0, range_low: i as f64, kind: Kind::Value })
            .collect(),
    )
}

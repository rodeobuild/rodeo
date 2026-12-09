//! @rodeo.build/pdf's CCITT fax decoder (../../src/pdfFax.ts) in Rust, step for step: the same code tables, the same
//! line rules, the same damage handling, rows and error messages, so the same packed rows to the bit.

use crate::util::{flag, handed, num};
use rodeo_format::{js, Obj, Value};
use std::sync::OnceLock;

/// The decoding parameters of a CCITTFaxDecode filter, as pdfFax.ts's FaxParms gives them (the fields the decoder reads).
pub struct Parms {
    pub k: f64,
    pub columns: f64,
    pub rows: f64,
    pub encoded_byte_align: bool,
    pub black_is_1: bool,
}

/// The decoded rows and how the decoding ended (pdfFax.ts's FaxDecoded).
pub struct Decoded {
    pub bits: Vec<u8>,
    pub rows: f64,
    pub decoded: usize,
    pub stopped_at: Option<usize>,
}

const MAX_FAX_PIXELS: f64 = 268_435_456.0;
/// Past this many bytes of packed rows the module hands the decoding to the TypeScript, which allocates as it does.
const MAX_OUT_BYTES: f64 = 2_147_483_647.0;
/// Past this many bytes of input the bit positions would not fit JavaScript's 32-bit shifts: the TypeScript reads it.
const MAX_IN_BYTES: usize = 1 << 28;

const WHITE_TERMINATING: &[&str] = &[
    "00110101", "000111", "0111", "1000", "1011", "1100", "1110", "1111", "10011", "10100", "00111", "01000", "001000", "000011", "110100", "110101",
    "101010", "101011", "0100111", "0001100", "0001000", "0010111", "0000011", "0000100", "0101000", "0101011", "0010011", "0100100", "0011000", "00000010", "00000011", "00011010",
    "00011011", "00010010", "00010011", "00010100", "00010101", "00010110", "00010111", "00101000", "00101001", "00101010", "00101011", "00101100", "00101101", "00000100", "00000101", "00001010",
    "00001011", "01010010", "01010011", "01010100", "01010101", "00100100", "00100101", "01011000", "01011001", "01011010", "01011011", "01001010", "01001011", "00110010", "00110011", "00110100",
];
const WHITE_MAKEUP: &[&str] = &[
    "11011", "10010", "010111", "0110111", "00110110", "00110111", "01100100", "01100101", "01101000", "01100111", "011001100", "011001101", "011010010", "011010011",
    "011010100", "011010101", "011010110", "011010111", "011011000", "011011001", "011011010", "011011011", "010011000", "010011001", "010011010", "011000", "010011011",
];
const BLACK_TERMINATING: &[&str] = &[
    "0000110111", "010", "11", "10", "011", "0011", "0010", "00011", "000101", "000100", "0000100", "0000101", "0000111", "00000100", "00000111", "000011000",
    "0000010111", "0000011000", "0000001000", "00001100111", "00001101000", "00001101100", "00000110111", "00000101000", "00000010111", "00000011000", "000011001010", "000011001011", "000011001100", "000011001101", "000001101000", "000001101001",
    "000001101010", "000001101011", "000011010010", "000011010011", "000011010100", "000011010101", "000011010110", "000011010111", "000001101100", "000001101101", "000011011010", "000011011011", "000001010100", "000001010101", "000001010110", "000001010111",
    "000001100100", "000001100101", "000001010010", "000001010011", "000000100100", "000000110111", "000000111000", "000000100111", "000000101000", "000001011000", "000001011001", "000000101011", "000000101100", "000001011010", "000001100110", "000001100111",
];
const BLACK_MAKEUP: &[&str] = &[
    "0000001111", "000011001000", "000011001001", "000001011011", "000000110011", "000000110100", "000000110101", "0000001101100", "0000001101101", "0000001001010", "0000001001011", "0000001001100", "0000001001101", "0000001110010",
    "0000001110011", "0000001110100", "0000001110101", "0000001110110", "0000001110111", "0000001010010", "0000001010011", "0000001010100", "0000001010101", "0000001011010", "0000001011011", "0000001100100", "0000001100101",
];
const EXTENDED_MAKEUP: &[&str] = &[
    "00000001000", "00000001100", "00000001101", "000000010010", "000000010011", "000000010100", "000000010101", "000000010110", "000000010111", "000000011100", "000000011101", "000000011110", "000000011111",
];

/// The code tables: a code of `len` bits, `code`, is entry `(1 << len) | code`, -1 where no code is.
struct Tables {
    white: Vec<i32>,
    black: Vec<i32>,
    modes: Vec<i32>,
}

/// The modes of two-dimensional coding, by their index (pdfFax.ts's MODE_NAMES: V0, VR1, VL1, horizontal, pass, VR2,
/// VL2, VR3, VL3), with each vertical mode's a1 offset (0 for the others, which do not use it).
const VERTICAL_OFFSET: [f64; 9] = [0.0, 1.0, -1.0, 0.0, 0.0, 2.0, -2.0, 3.0, -3.0];
const MODE_HORIZONTAL: i32 = 3;
const MODE_PASS: i32 = 4;

fn code_table(entries: &[(&str, i32)]) -> Vec<i32> {
    let mut t = vec![-1i32; 1 << 14];
    for (bits, value) in entries {
        let code = u32::from_str_radix(bits, 2).unwrap_or(0) as usize;
        t[(1usize << bits.len()) | code] = *value;
    }
    t
}

/// Terminating codes (run 0 to 63), make-up codes (64 to 2560) and the extended codes both colours share (1792 to 2560).
fn run_entries(terminating: &[&'static str], makeup: &[&'static str]) -> Vec<(&'static str, i32)> {
    let mut entries: Vec<(&'static str, i32)> = terminating.iter().enumerate().map(|(run, bits)| (*bits, run as i32)).collect();
    for (i, bits) in makeup.iter().enumerate() {
        entries.push((bits, 64 * (i as i32 + 1)));
    }
    for (i, bits) in EXTENDED_MAKEUP.iter().enumerate() {
        entries.push((bits, 1792 + 64 * i as i32));
    }
    entries
}

fn tables() -> &'static Tables {
    static TABLES: OnceLock<Tables> = OnceLock::new();
    TABLES.get_or_init(|| Tables {
        white: code_table(&run_entries(WHITE_TERMINATING, WHITE_MAKEUP)),
        black: code_table(&run_entries(BLACK_TERMINATING, BLACK_MAKEUP)),
        modes: code_table(&[("1", 0), ("011", 1), ("010", 2), ("001", 3), ("0001", 4), ("000011", 5), ("000010", 6), ("0000011", 7), ("0000010", 8)]),
    })
}

/// A decoding error that ends the data at this point (pdfFax.ts's FaxError).
#[derive(Debug)]
pub struct FaxError;

/// The bits of the data, most significant first (pdfFax.ts's BitReader).
struct Bits<'a> {
    data: &'a [u8],
    pos: usize,
    bits: usize,
}

impl Bits<'_> {
    fn left(&self) -> usize {
        self.bits - self.pos
    }

    fn bit_at(&self, at: usize) -> u32 {
        ((self.data[at >> 3] >> (7 - (at & 7))) & 1) as u32
    }

    fn bit(&mut self) -> Result<u32, FaxError> {
        if self.pos >= self.bits {
            return Err(FaxError);
        }
        let b = self.bit_at(self.pos);
        self.pos += 1;
        Ok(b)
    }

    fn align(&mut self) {
        self.pos = self.bits.min((self.pos + 7) & !7);
    }
}

/// Reads one code of a table, bit by bit, and gives the value it stands for.
fn read_code(br: &mut Bits, t: &[i32]) -> Result<i32, FaxError> {
    let mut code = 0usize;
    for len in 1..14 {
        code = (code << 1) | br.bit()? as usize;
        let v = t[(1usize << len) | code];
        if v >= 0 {
            return Ok(v);
        }
    }
    Err(FaxError)
}

/// One run of a colour: its make-up codes add up, and a terminating code ends it.
fn read_run(br: &mut Bits, t: &Tables, black: bool) -> Result<f64, FaxError> {
    let table = if black { &t.black } else { &t.white };
    let mut run = 0i64;
    loop {
        let v = read_code(br, table)?;
        run += v as i64;
        if v < 64 {
            return Ok(run as f64);
        }
    }
}

/// The number of zero bits from `at` before a 1, or -1 when the data ends first.
fn zeros_ahead(br: &Bits, at: usize) -> i64 {
    let mut p = at;
    while p < br.bits && br.bit_at(p) == 0 {
        p += 1;
    }
    if p < br.bits {
        (p - at) as i64
    } else {
        -1
    }
}

fn eol_ahead(br: &Bits) -> bool {
    zeros_ahead(br, br.pos) >= 11
}

/// Consumes the next end-of-line pattern with any fill zeros before it; false when none comes next.
fn skip_eol(br: &mut Bits) -> bool {
    let z = zeros_ahead(br, br.pos);
    if z < 11 {
        return false;
    }
    br.pos += z as usize + 1;
    true
}

/// Records a change of colour at `at`; two changes at one place cancel, which keeps the changes alternating in colour.
fn push_change(changes: &mut Vec<f64>, at: f64, columns: f64) {
    let at = if at > columns { columns } else { at };
    if changes.last() == Some(&at) {
        changes.pop();
    } else {
        changes.push(at);
    }
}

/// One line coded one-dimensionally (T.4 section 4.1): runs of white and black, starting with white.
fn line_1d(br: &mut Bits, t: &Tables, columns: f64) -> Result<Vec<f64>, FaxError> {
    let mut changes = Vec::new();
    let mut pos = 0.0f64;
    let mut black = false;
    while pos < columns {
        pos += read_run(br, t, black)?;
        if pos > columns {
            pos = columns;
        }
        push_change(&mut changes, pos, columns);
        black = !black;
    }
    Ok(changes)
}

/// One line coded two-dimensionally (T.4 section 4.2, T.6 section 2.2) against the reference line's changes.
fn line_2d(br: &mut Bits, t: &Tables, columns: f64, reference: &[f64]) -> Result<Vec<f64>, FaxError> {
    let mut changes = Vec::new();
    let mut a0 = -1.0f64;
    let mut black = false;
    let mut cursor = 0usize;
    while a0 < columns {
        while cursor < reference.len() && reference[cursor] <= a0 {
            cursor += 1;
        }
        // a change to black sits at an even index of the reference line, a change to white at an odd one
        let want = if black { 1 } else { 0 };
        let mut i = cursor;
        while i < reference.len() && (i & 1) != want {
            i += 1;
        }
        let b1 = if i < reference.len() { reference[i] } else { columns };
        let b2 = if i + 1 < reference.len() { reference[i + 1] } else { columns };
        let mode = read_code(br, &t.modes)?;
        if mode == MODE_PASS {
            a0 = b2;
        } else if mode == MODE_HORIZONTAL {
            let start = a0.max(0.0);
            let r1 = read_run(br, t, black)?;
            let r2 = read_run(br, t, !black)?;
            let a1 = js::min(columns, start + r1);
            let a2 = js::min(columns, a1 + r2);
            push_change(&mut changes, a1, columns);
            push_change(&mut changes, a2, columns);
            a0 = a2;
        } else {
            let a1 = b1 + VERTICAL_OFFSET[mode as usize];
            if a1 < a0.max(0.0) || a1 > columns {
                return Err(FaxError);
            }
            push_change(&mut changes, a1, columns);
            black = !black;
            a0 = a1;
        }
    }
    Ok(changes)
}

/// Packs one line's changes into the bytes from `at` (a black pixel is the bit `black_bit`).
fn pack_line(changes: &[f64], columns: f64, black_bit: u8, out: &mut [u8], at: usize) {
    let white_bit = 1 - black_bit;
    let row_end = at + (columns / 8.0).ceil() as usize;
    for b in &mut out[at..row_end] {
        *b = if white_bit == 1 { 0xff } else { 0 };
    }
    let mut k = 0usize;
    while k < changes.len() {
        let from = changes[k];
        let to = if k + 1 < changes.len() { changes[k + 1] } else { columns };
        let end = if to < columns { to } else { columns };
        let mut x = from;
        while x < end {
            let xi = x as usize;
            let byte = at + (xi >> 3);
            let mask = 0x80u8 >> (xi & 7);
            if black_bit == 1 {
                out[byte] |= mask;
            } else {
                out[byte] &= !mask;
            }
            x += 1.0;
        }
        k += 2;
    }
}

/// The next line's changes, or None where the decoding stops cleanly (a second end-of-line, or a mixed stream's tag
/// followed by one).
fn next_line(br: &mut Bits, p: &Parms, columns: f64, reference: &[f64], t: &Tables) -> Result<Option<Vec<f64>>, FaxError> {
    if p.k < 0.0 && p.encoded_byte_align {
        br.align();
    }
    let mut eols = 0;
    while skip_eol(br) {
        eols += 1;
    }
    // two end-of-lines in a row are the end of the data (EOFB for Group 4, RTC for Group 3)
    if eols >= 2 {
        return Ok(None);
    }
    if p.encoded_byte_align && p.k >= 0.0 && eols == 0 {
        br.align();
    }
    let mut two_d = p.k < 0.0;
    if p.k > 0.0 {
        if br.left() == 0 {
            return Ok(None);
        }
        two_d = br.bit()? == 0;
        // a tag bit followed by another end-of-line is the end of a mixed stream's data
        if eol_ahead(br) {
            return Ok(None);
        }
    }
    let changes = if two_d { line_2d(br, t, columns, reference)? } else { line_1d(br, t, columns)? };
    Ok(Some(changes))
}

/// The rows of the data, with how the decoding ended (pdfFax.ts's ccittFaxDetail).
pub fn decode(data: &[u8], p: &Parms) -> Result<Decoded, String> {
    let columns = p.columns.floor();
    if !(columns >= 1.0) {
        return Err("the fax picture has no columns".to_string());
    }
    let row_bytes = (columns / 8.0).ceil();
    let limit = if p.rows > 0.0 { p.rows.floor() } else { f64::INFINITY };
    if limit != f64::INFINITY && limit * columns > MAX_FAX_PIXELS {
        return Err("the fax picture is too large".to_string());
    }
    if data.len() > MAX_IN_BYTES {
        return Err(handed());
    }
    let black_bit: u8 = if p.black_is_1 { 1 } else { 0 };
    let t = tables();
    let mut br = Bits { data, pos: 0, bits: data.len() * 8 };
    let mut lines: Vec<Vec<f64>> = Vec::new();
    let mut stopped_at = None;
    while (lines.len() as f64) < limit && br.left() > 0 {
        let start = br.pos;
        let reference: &[f64] = lines.last().map_or(&[], |v| v.as_slice());
        match next_line(&mut br, p, columns, reference, t) {
            Ok(None) => break,
            Ok(Some(changes)) => lines.push(changes),
            Err(FaxError) => {
                // a tail of zero bits is padding, not damage
                if zeros_ahead(&br, start) == -1 {
                    break;
                }
                stopped_at = Some(lines.len());
                break;
            }
        }
    }
    let decoded = lines.len();
    if decoded == 0 {
        return Err("the fax data decodes to no row".to_string());
    }
    let rows = if limit == f64::INFINITY { decoded as f64 } else { limit };
    let total = rows * row_bytes;
    if total > MAX_OUT_BYTES {
        return Err(handed());
    }
    let row_len = row_bytes as usize;
    let mut bits = vec![0u8; total as usize];
    for (y, changes) in lines.iter().enumerate() {
        pack_line(changes, columns, black_bit, &mut bits, y * row_len);
    }
    // rows the data did not reach are white
    let white = if black_bit == 1 { 0 } else { 0xff };
    for y in decoded..rows as usize {
        bits[y * row_len..(y + 1) * row_len].fill(white);
    }
    Ok(Decoded { bits, rows, decoded, stopped_at })
}

/// The parameters from the TypeScript's FaxParms object (what the decoder reads).
pub fn parms_of(v: &Value) -> Result<Parms, String> {
    if !matches!(v, Value::Obj(_)) {
        return Err(handed());
    }
    Ok(Parms {
        k: num(v.get("K"))?,
        columns: num(v.get("Columns"))?,
        rows: num(v.get("Rows"))?,
        encoded_byte_align: flag(v.get("EncodedByteAlign"))?,
        black_is_1: flag(v.get("BlackIs1"))?,
    })
}

/// pdfFax.ts's ccittFaxDetail as a value: { bits, rows, decoded, stoppedAt }.
pub fn detail_value(data: &[u8], parms: &Value) -> Result<Value, String> {
    let d = decode(data, &parms_of(parms)?)?;
    Ok(Value::Obj(
        Obj::new()
            .set("bits", Value::Bytes(d.bits))
            .set("rows", d.rows)
            .set("decoded", d.decoded)
            .set("stoppedAt", d.stopped_at.map_or(Value::Null, |n| Value::Num(n as f64)))
            .0,
    ))
}

/// pdfFax.ts's ccittFax: the packed rows.
pub fn bits_value(data: &[u8], parms: &Value) -> Result<Value, String> {
    Ok(Value::Bytes(decode(data, &parms_of(parms)?)?.bits))
}

/// pdfFax.ts's faxParms(o, picture): the filter's parameters with Table 11's defaults.
pub fn fax_parms(o: &Value, picture: &Value) -> Result<Value, String> {
    let int = |v: &Value, dflt: f64| -> f64 {
        match v {
            Value::Num(n) if n.is_finite() => n.trunc(),
            _ => dflt,
        }
    };
    let flag_of = |v: &Value, dflt: bool| -> bool {
        match v {
            Value::Bool(b) => *b,
            _ => dflt,
        }
    };
    // `picture && picture.width >= 1 ? Math.trunc(picture.width) : dflt`, read as JavaScript reads it
    let picture_dim = |name: &str, dflt: f64| -> Result<f64, String> {
        match picture {
            Value::Obj(_) => match picture.get(name) {
                Value::Num(n) => Ok(if *n >= 1.0 { n.trunc() } else { dflt }),
                Value::Undefined | Value::Null => Ok(dflt),
                _ => Err(handed()),
            },
            Value::Null | Value::Undefined => Ok(dflt),
            _ => Err(handed()),
        }
    };
    let (w, h) = (picture_dim("width", 1728.0)?, picture_dim("height", 0.0)?);
    let (columns, rows) = (int(o.get("Columns"), w), int(o.get("Rows"), h));
    Ok(Value::Obj(
        Obj::new()
            .set("K", int(o.get("K"), 0.0))
            .set("Columns", columns)
            .set("Rows", rows)
            .set("EncodedByteAlign", flag_of(o.get("EncodedByteAlign"), false))
            .set("EndOfLine", flag_of(o.get("EndOfLine"), false))
            .set("EndOfBlock", flag_of(o.get("EndOfBlock"), true))
            .set("BlackIs1", flag_of(o.get("BlackIs1"), false))
            .set("DamagedRowsBeforeError", int(o.get("DamagedRowsBeforeError"), 0.0))
            .0,
    ))
}

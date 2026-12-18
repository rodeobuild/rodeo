//! The lean forms of parseDelimited and delimitedText (operations 20 and 21), made to win on a module's first call.
//!
//! A module's first call compiles every function it reaches (V8 compiles each one the first time it runs), and runs its
//! loops in that first, quick compiler's code until the engine has compiled them again behind it. So these two reach
//! little: no Value is built for the answer (the answer's bytes are written here, `wasm::encoded`, so value.rs's writer,
//! its key tables and their hash maps never run), the byte loops test a table rather than call `contains` or split on a
//! pattern, and the work for each row is its own small function, called once a row, which the engine swaps for its
//! optimised code part way through a big sheet.
//!
//! 20 parseCells([text, sep, part]) → one Uint32Array: [rows, cells, units read, each row's cell count…, each cell's s
//! and e…, pieces…]. With `part` true the text is a part of a longer one, read to its last whole row (see `parse`), so
//! index.ts sends a long text a part at a time and the module's memory stays small (a first call that grows it by tens
//! of megabytes brings on full collections in the engine, which cost more than the TypeScript's whole read).
//! Cell k is text.slice(s, e) in UTF-16 units; where s is EXTRA, e is where its pieces start in the pieces part:
//! [count, s1, e1, s2, e2…], the cell's text being those slices joined (a doubled quote, or text after a closing quote,
//! splits a value into pieces: every piece of a value is a slice of the text, the kept quote of a pair included).
//! 21 delimitedCells([text, cells, format]) → the text: `text` is the rows' cells joined by NUL and the rows by U+0001
//! (delimited.ts's flatRows), `cells` a Uint32Array of each row's count; a stray NUL or U+0001 in a cell gives other
//! counts, and the rows are then the TypeScript's to write.
//! 22 parseFileCells([text, sep, part]) → [offsets, numbers]: 20's offsets, but a cell whose value is a plain number
//! (cellOf's rule) is s = NUM, e its index in the numbers (a Float64Array), as readWorksheetFile's CSV and TSV need.
//! 23 plainFlags([texts, count]) → a Uint8Array: isPlainNumber of each text, the texts joined by NUL (formattedRows).

use crate::read::{plain_number, single_unit};
use rodeo_format::wasm::{encoded, le_bytes, to_typescript};
use rodeo_format::Value;

/// s of a cell made of more than one piece.
const EXTRA: u32 = u32::MAX;
/// s of a cell whose value is a number (operation 22).
const NUM: u32 = u32::MAX - 1;

// The byte loops read the text eight bytes at a time (a u64 word) and flag the bytes that may matter: `eq` flags the
// bytes equal to one, `below` the bytes under one. Each flags its first such byte exactly (a byte above it may be flagged
// falsely, by the subtraction's borrow), so a loop takes the first flag, looks at that byte, and goes on past it when it
// does not matter.
const ONES: u64 = 0x0101_0101_0101_0101;
const HIGHS: u64 = 0x8080_8080_8080_8080;

#[inline(always)]
fn eq(w: u64, c: u8) -> u64 {
    let v = w ^ (ONES * c as u64);
    v.wrapping_sub(ONES) & !v & HIGHS
}

#[inline(always)]
fn below(w: u64, c: u8) -> u64 {
    w.wrapping_sub(ONES * c as u64) & !w & HIGHS
}

#[inline(always)]
fn word(b: &[u8], i: usize) -> u64 {
    let mut w = [0u8; 8];
    w.copy_from_slice(&b[i..i + 8]);
    u64::from_le_bytes(w)
}

/// The first byte at or after `i` that ends an unquoted piece of a value (`stop`, a carriage return or a line feed:
/// parseDelimited's stop pattern), or the text's end.
#[inline(always)]
fn to_stop(b: &[u8], mut i: usize, stop: u8) -> usize {
    let n = b.len();
    while i + 8 <= n {
        let w = word(b, i);
        let m = below(w, b'\r' + 1) | eq(w, stop);
        if m == 0 {
            i += 8;
            continue;
        }
        i += (m.trailing_zeros() / 8) as usize;
        let c = b[i];
        if c == stop || c == b'\r' || c == b'\n' {
            return i;
        }
        i += 1;
    }
    while i < n && !(b[i] == stop || b[i] == b'\r' || b[i] == b'\n') {
        i += 1;
    }
    i
}

/// The first quote at or after `i`, or the text's end.
#[inline(always)]
fn to_quote(b: &[u8], mut i: usize) -> usize {
    let n = b.len();
    while i + 8 <= n {
        let m = eq(word(b, i), b'"');
        if m != 0 {
            return i + (m.trailing_zeros() / 8) as usize;
        }
        i += 8;
    }
    while i < n && b[i] != b'"' {
        i += 1;
    }
    i
}

/// A Uint32Array as value.rs writes one (tag 13, the count, the numbers), from its parts in order, onto `out`.
fn put_u32s(out: &mut Vec<u8>, parts: &[&[u32]]) {
    let count: usize = parts.iter().map(|p| p.len()).sum();
    out.reserve(5 + count * 4);
    out.push(13);
    out.extend_from_slice(&(count as u32).to_le_bytes());
    for p in parts {
        match le_bytes(p) {
            Some(b) => out.extend_from_slice(b),
            None => {
                for x in p.iter() {
                    out.extend_from_slice(&x.to_le_bytes());
                }
            }
        }
    }
}

/// A Float64Array as value.rs writes one (tag 11, the count, the numbers), onto `out`.
fn put_f64s(out: &mut Vec<u8>, nums: &[f64]) {
    out.reserve(5 + nums.len() * 8);
    out.push(11);
    out.extend_from_slice(&(nums.len() as u32).to_le_bytes());
    match le_bytes(nums) {
        Some(b) => out.extend_from_slice(b),
        None => {
            for x in nums {
                out.extend_from_slice(&x.to_le_bytes());
            }
        }
    }
}

/// The text read by parseDelimited's rules, cell by cell.
struct Parse<'a> {
    b: &'a [u8],
    t: &'a str,
    /// the separator's bytes when it is one UTF-16 unit (parseDelimited's `ch === sep`), else empty: it never matches
    sep: &'a [u8],
    /// its first byte, or 256 (no byte) when it never matches
    sep0: u16,
    /// the separator parseDelimited's stop pattern stops at: a tab, a semicolon, else a comma
    stop: u8,
    ascii: bool,
    /// UTF-16 units before byte `byte` (moving forward only: offsets are asked in order)
    byte: usize,
    unit: usize,
    /// each row's cell count
    rows: Vec<u32>,
    /// each cell's s and e
    cells: Vec<u32>,
    /// the pieces of the values made of more than one
    extra: Vec<u32>,
    /// the value being read, as byte offsets [s, e, s, e…] of its pieces
    value: Vec<usize>,
    in_row: u32,
    /// whether a value that is a plain number is given as one (cellOf's rule, operation 22), in `nums`
    kinds: bool,
    nums: Vec<f64>,
    /// a value of more than one piece, joined, to be tested as a number
    joined: String,
    /// whether the last row read ended at a line break (not the text's end)
    broke: bool,
}

impl Parse<'_> {
    #[inline(always)]
    fn unit(&mut self, b: usize) -> u32 {
        if self.ascii {
            return b as u32;
        }
        self.units(b)
    }

    /// unit(b) for text that is not all ASCII: the UTF-16 units of the characters since the last asked.
    #[inline(never)]
    fn units(&mut self, b: usize) -> u32 {
        for c in self.t[self.byte..b].chars() {
            self.unit += c.len_utf16();
        }
        self.byte = b;
        self.unit as u32
    }

    /// `value += text.slice(a, b)`: a piece next to the last one lengthens it.
    fn piece(&mut self, a: usize, b: usize) {
        if a == b {
            return;
        }
        let n = self.value.len();
        if n > 0 && self.value[n - 1] == a {
            self.value[n - 1] = b;
        } else {
            self.value.push(a);
            self.value.push(b);
        }
    }

    /// row.push(value); value = "".
    fn finish_cell(&mut self) {
        self.in_row += 1;
        match self.value.len() {
            0 => {
                self.cells.push(0);
                self.cells.push(0);
            }
            2 => {
                let (a, b) = (self.value[0], self.value[1]);
                self.one(a, b);
            }
            n => {
                if self.kinds {
                    self.joined.clear();
                    for k in (0..n).step_by(2) {
                        let (a, b) = (self.value[k], self.value[k + 1]);
                        self.joined.push_str(&self.t[a..b]);
                    }
                    if let Some(x) = plain_number(&self.joined) {
                        self.number(x);
                        self.value.clear();
                        return;
                    }
                }
                self.cells.push(EXTRA);
                self.cells.push(self.extra.len() as u32);
                self.extra.push((n / 2) as u32);
                for k in 0..n {
                    let u = self.unit(self.value[k]);
                    self.extra.push(u);
                }
            }
        }
        self.value.clear();
    }

    /// One row from byte `i`, to its line break (or the text's end): where the next row starts.
    #[inline(never)]
    fn row(&mut self, mut i: usize) -> usize {
        let b = self.b;
        let n = b.len();
        self.broke = false;
        while i < n {
            let c = b[i];
            if c == b'"' && self.value.is_empty() {
                // a quoted value, to its closing quote; a doubled quote keeps its first
                i += 1;
                loop {
                    let q = to_quote(b, i);
                    if q == n {
                        self.piece(i, n);
                        i = n;
                        break;
                    }
                    if q + 1 < n && b[q + 1] == b'"' {
                        self.piece(i, q + 1);
                        i = q + 2;
                    } else {
                        self.piece(i, q);
                        i = q + 1;
                        break;
                    }
                }
                continue;
            }
            if c as u16 == self.sep0 && (self.sep.len() == 1 || b[i..].starts_with(self.sep)) {
                self.finish_cell();
                i += self.sep.len();
            } else if c == b'\r' || c == b'\n' {
                self.finish_cell();
                self.rows.push(self.in_row);
                self.in_row = 0;
                self.broke = true;
                return i + if c == b'\r' && i + 1 < n && b[i + 1] == b'\n' { 2 } else { 1 };
            } else {
                // from the next character, as parseDelimited searches
                let e = to_stop(b, i + utf8_len(c), self.stop);
                if self.value.is_empty() {
                    // most values are one piece ended by the separator, a line break or the text's end: taken whole
                    // here, as the loop would take them over the next turn
                    if e == n {
                        self.whole(i, e);
                        self.rows.push(self.in_row);
                        self.in_row = 0;
                        return n;
                    }
                    let d = b[e];
                    if d as u16 == self.sep0 && self.sep.len() == 1 {
                        self.whole(i, e);
                        i = e + 1;
                        continue;
                    }
                    if d == b'\r' || d == b'\n' {
                        self.whole(i, e);
                        self.rows.push(self.in_row);
                        self.in_row = 0;
                        self.broke = true;
                        return e + if d == b'\r' && e + 1 < n && b[e + 1] == b'\n' { 2 } else { 1 };
                    }
                }
                self.piece(i, e);
                i = e;
            }
        }
        n
    }

    /// row.push(text.slice(a, b)), for a value of one piece.
    #[inline]
    fn whole(&mut self, a: usize, b: usize) {
        self.in_row += 1;
        self.one(a, b);
    }

    /// The cell of a value of one piece, text[a..b], not empty: its offsets, or its number.
    #[inline(always)]
    fn one(&mut self, a: usize, b: usize) {
        if self.kinds {
            if let Some(x) = plain_number(&self.t[a..b]) {
                self.number(x);
                return;
            }
        }
        let s = self.unit(a);
        let e = self.unit(b);
        self.cells.push(s);
        self.cells.push(e);
    }

    /// A cell whose value is a plain number: NUM, then its index in `nums`.
    fn number(&mut self, x: f64) {
        self.cells.push(NUM);
        self.cells.push(self.nums.len() as u32);
        self.nums.push(x);
    }
}

/// The bytes of the UTF-8 character that starts with `c`.
fn utf8_len(c: u8) -> usize {
    if c < 0x80 {
        1
    } else if c < 0xe0 {
        2
    } else if c < 0xf0 {
        3
    } else {
        4
    }
}

/// Operation 20: parseDelimited(text, sep) as offsets (see the top of this file), the same rows cell for cell.
pub fn parse_cells(t: &str, sep: &str, part: bool) -> Value {
    let (p, read) = parse(t, sep, false, part);
    let head = [p.rows.len() as u32, (p.cells.len() / 2) as u32, read];
    let mut out = Vec::new();
    put_u32s(&mut out, &[&head, &p.rows, &p.cells, &p.extra]);
    encoded(out)
}

/// Operation 22: the rows of parseDelimited(text, sep) with cellOf's numbers, as [offsets, numbers]: the offsets as
/// operation 20's, but a cell whose value is a plain number (isPlainNumber) has s = NUM and e its index in the numbers,
/// Number(value.trim()). An empty value is a cell with s = e (cellOf's null).
pub fn parse_file_cells(t: &str, sep: &str, part: bool) -> Value {
    let (p, read) = parse(t, sep, true, part);
    let head = [p.rows.len() as u32, (p.cells.len() / 2) as u32, read];
    // an array of two (value.rs tag 6): the offsets, the numbers, in room taken once (a Vec grown twice held the old
    // and the new room at once, which made the module's memory double past what the call reserves)
    let words = head.len() + p.rows.len() + p.cells.len() + p.extra.len();
    let mut out = Vec::with_capacity(5 + 5 + words * 4 + 5 + p.nums.len() * 8);
    out.extend_from_slice(&[6, 2, 0, 0, 0]);
    put_u32s(&mut out, &[&head, &p.rows, &p.cells, &p.extra]);
    put_f64s(&mut out, &p.nums);
    encoded(out)
}

/// The text read by parseDelimited's rules: each row's cell count, each cell, and (with `kinds`) the numbers; and how
/// many UTF-16 units of it the rows are. `part` reads a part of a longer text: the rows that end at a line break before
/// the part's last character (a CR there may be the first of a CRLF), the rest left for the next part, which starts
/// where these rows end (parseDelimited starts each row afresh, so the parts' rows are the text's).
fn parse<'a>(t: &'a str, sep: &'a str, kinds: bool, part: bool) -> (Parse<'a>, u32) {
    let b = t.as_bytes();
    let stop = if sep == "\t" {
        b'\t'
    } else if sep == ";" {
        b';'
    } else {
        b','
    };
    let sep: &[u8] = if single_unit(sep).is_some() { sep.as_bytes() } else { &[] };
    let mut p = Parse {
        b,
        t,
        sep,
        sep0: sep.first().map_or(256, |&c| c as u16),
        stop,
        ascii: t.is_ascii(),
        byte: 0,
        unit: 0,
        rows: Vec::new(),
        cells: Vec::new(),
        extra: Vec::new(),
        value: Vec::new(),
        in_row: 0,
        kinds,
        nums: Vec::new(),
        joined: String::new(),
        broke: false,
    };
    let mut i = 0;
    if part {
        // where the last whole row ends: rows, cells, pieces, numbers, and the UTF-16 units read
        let mut mark = (0, 0, 0, 0, 0);
        while i < b.len() {
            i = p.row(i);
            if p.broke && i < b.len() {
                let unit = p.unit(i);
                mark = (p.rows.len(), p.cells.len(), p.extra.len(), p.nums.len(), unit);
            }
        }
        p.rows.truncate(mark.0);
        p.cells.truncate(mark.1);
        p.extra.truncate(mark.2);
        p.nums.truncate(mark.3);
        return (p, mark.4);
    }
    while i < b.len() {
        i = p.row(i);
    }
    // a last line with no break is a row; a last empty line is none
    if !p.value.is_empty() || p.in_row > 0 {
        p.finish_cell();
        p.rows.push(p.in_row);
    }
    let read = p.unit(b.len());
    (p, read)
}

/// What each byte is to the writer: a cell's end (NUL), a row's end (U+0001), one the value is changed for (quoted, or
/// made one line), or plain.
const PLAIN: u8 = 0;
const CELL_END: u8 = 1;
const ROW_END: u8 = 2;
const SPECIAL: u8 = 3;
const fn classes(specials: &[u8]) -> [u8; 256] {
    let mut t = [PLAIN; 256];
    let mut k = 0;
    while k < specials.len() {
        t[specials[k] as usize] = SPECIAL;
        k += 1;
    }
    t[0] = CELL_END;
    t[1] = ROW_END;
    t
}
static WRITE_COMMA: [u8; 256] = classes(b",\"\r\n");
static WRITE_SEMI: [u8; 256] = classes(b";\"\r\n");
static WRITE_TAB: [u8; 256] = classes(b"\t\r\n");

/// The rows being written by delimitedText's rules.
struct Write<'a> {
    b: &'a [u8],
    class: &'static [u8; 256],
    tab: bool,
    sep: u8,
    out: Vec<u8>,
}

/// `v` onto `out`.
#[inline(always)]
fn put(out: &mut Vec<u8>, v: &[u8]) {
    out.extend_from_slice(v);
}

const L7: u64 = 0x7f7f_7f7f_7f7f_7f7f;
/// 0x60 in each byte: a byte under 0x20 gets bit 7 clear when this is added to its low seven bits.
const UNDER_20: u64 = 0x6060_6060_6060_6060;

/// Bit 7 of each byte of `w` that is zero: exact, where `eq` is exact only up to the first such byte (no borrow crosses
/// a byte here, since the low seven bits added to 0x7F never carry out).
#[inline(always)]
fn zeros(w: u64) -> u64 {
    !((((w & L7) + L7) | w)) & HIGHS
}

/// Bit 7 of each byte of `w` under 0x20: exact (see `zeros`).
#[inline(always)]
fn under_20(w: u64) -> u64 {
    !((((w & L7) + UNDER_20) | w)) & HIGHS
}

/// The first U+0001 at or after `i` (a row's end in the flat form), or the text's end.
#[inline(always)]
fn find_one(b: &[u8], mut i: usize) -> usize {
    let n = b.len();
    while i + 8 <= n {
        let m = eq(word(b, i), 1);
        if m != 0 {
            return i + (m.trailing_zeros() / 8) as usize;
        }
        i += 8;
    }
    while i < n && b[i] != 1 {
        i += 1;
    }
    i
}

impl Write<'_> {
    /// One row of `count` cells from byte `start`, as `row_by_cell` writes it. A row none of whose values changes (no
    /// quote, separator or control character but NUL in it) is copied whole, each NUL made the separator, in two passes
    /// the compiler vectorises; a row that changes goes to `row_by_cell`.
    #[inline(never)]
    fn row(&mut self, start: usize, count: u32, last: bool) -> Option<(usize, bool)> {
        let b = self.b;
        let n = b.len();
        let end = find_one(b, start);
        let more = end < n;
        let sep = self.sep;
        let at = self.out.len();
        self.out.reserve(end - start + 2);
        let mut nuls = 0u32;
        let mut filled = false;
        let mut changed = false;
        let mut i = start;
        // eight bytes a step: a word that holds a quote, the separator or a control character but NUL ends the plain
        // path; the rest is written with its NULs made the separator (a zero byte plus sep, no carry between bytes)
        while i + 8 <= end {
            let w = word(b, i);
            let z = zeros(w);
            let change = (under_20(w) & !z) | zeros(w ^ (ONES * b'"' as u64)) | zeros(w ^ (ONES * sep as u64));
            if change != 0 {
                changed = true;
                break;
            }
            nuls += z.count_ones();
            filled |= z != HIGHS;
            self.out.extend_from_slice(&w.wrapping_add((z >> 7).wrapping_mul(sep as u64)).to_le_bytes());
            i += 8;
        }
        if !changed {
            for &c in &b[i..end] {
                if c == b'"' || c == sep || (c < b' ' && c != 0) {
                    changed = true;
                    break;
                }
                if c == 0 {
                    nuls += 1;
                    self.out.push(sep);
                } else {
                    filled = true;
                    self.out.push(c);
                }
            }
        }
        if changed {
            self.out.truncate(at);
            return self.row_by_cell(start, count, last);
        }
        // a row of no cells reads as one empty cell; every row but the last ends at a U+0001
        if nuls + 1 != count.max(1) || (count == 0 && end > start) || more == last {
            return None;
        }
        self.out.extend_from_slice(b"\r\n");
        Some((if more { end + 1 } else { end }, filled))
    }

    /// `v` with its quotes doubled (and, tab-delimited, each run of tabs and line breaks one space), onto out.
    fn changed(&mut self, v: &[u8], quote: bool) {
        if quote {
            self.out.push(b'"');
        }
        let mut k = 0;
        while k < v.len() {
            let c = v[k];
            if c == b'"' && quote {
                self.out.extend_from_slice(b"\"\"");
                k += 1;
            } else if self.tab && (c == b'\t' || c == b'\r' || c == b'\n') {
                self.out.push(b' ');
                while k < v.len() && (v[k] == b'\t' || v[k] == b'\r' || v[k] == b'\n') {
                    k += 1;
                }
            } else {
                self.out.push(c);
                k += 1;
            }
        }
        if quote {
            self.out.push(b'"');
        }
    }

    /// One row of `count` cells from byte `i`: where the next row starts, and whether a cell holds a value; None when
    /// the text doesn't hold the row as counted.
    #[inline(never)]
    fn row_by_cell(&mut self, mut i: usize, count: u32, last: bool) -> Option<(usize, bool)> {
        let b = self.b;
        let n = b.len();
        let mut cells = 0u32;
        let mut filled = false;
        // whether the row ended at a U+0001 (another row follows) rather than at the text's end
        let mut more = false;
        loop {
            // one cell, to its NUL, its row's end or the text's end
            let start = i;
            let mut special = false;
            let mut end = 0;
            while i < n {
                // plain bytes passed a word at a time: a word with no byte under a space, no quote and no separator
                // (a tab is under a space) is all plain
                while i + 8 <= n {
                    let w = word(b, i);
                    let m = below(w, b' ') | eq(w, b'"') | eq(w, self.sep);
                    if m != 0 {
                        i += (m.trailing_zeros() / 8) as usize;
                        break;
                    }
                    i += 8;
                }
                if i == n {
                    break;
                }
                let k = self.class[b[i] as usize];
                if k == PLAIN {
                    i += 1;
                } else if k == SPECIAL {
                    special = true;
                    i += 1;
                } else {
                    end = k;
                    break;
                }
            }
            let v = &b[start..i];
            if count > 0 {
                if cells > 0 {
                    self.out.push(self.sep);
                }
                if !v.is_empty() {
                    filled = true;
                    if self.tab {
                        // made one line; quoted too when it starts with a quote, or the reader takes it as quoted
                        let quote = v[0] == b'"';
                        if special || quote {
                            self.changed(v, quote);
                        } else {
                            put(&mut self.out, v);
                        }
                    } else if special {
                        self.changed(v, true);
                    } else {
                        put(&mut self.out, v);
                    }
                }
            } else if !v.is_empty() {
                return None;
            }
            cells += 1;
            if end == CELL_END {
                i += 1;
            } else {
                if end == ROW_END {
                    i += 1;
                    more = true;
                }
                break;
            }
        }
        // a row of no cells reads as one empty cell; every row but the last ends at a U+0001
        if cells != count.max(1) || more == last {
            return None;
        }
        self.out.extend_from_slice(b"\r\n");
        Some((i, filled))
    }
}

/// Operation 21: delimitedText(rows, format) of the rows' flat form (see the top of this file), the same text.
pub fn delimited_cells(text: &str, cells: &[u32], format: &str) -> Result<Value, String> {
    let mismatch = || to_typescript("a sheet's cells the module does not read as the TypeScript joined them");
    let b = text.as_bytes();
    let (class, sep) = if format == "tab" {
        (&WRITE_TAB, b'\t')
    } else if format == "comma" {
        (&WRITE_COMMA, b',')
    } else {
        (&WRITE_SEMI, b';')
    };
    let mut w = Write { b, class, tab: format == "tab", sep, out: Vec::with_capacity(5 + b.len() + b.len() / 8 + 2 * cells.len()) };
    // the answer is a string (value.rs tag 5): its length is written once the text is
    w.out.extend_from_slice(&[5, 0, 0, 0, 0]);
    // the text up to the last row that holds a value: trailing empty rows are left out
    let mut kept = w.out.len();
    if cells.is_empty() {
        if !b.is_empty() {
            return Err(mismatch());
        }
    } else {
        let mut i = 0;
        let last = cells.len() - 1;
        for (r, &count) in cells.iter().enumerate() {
            let (next, filled) = w.row(i, count, r == last).ok_or_else(mismatch)?;
            i = next;
            if filled {
                kept = w.out.len();
            }
        }
    }
    w.out.truncate(kept);
    let len = (w.out.len() - 5) as u32;
    w.out[1..5].copy_from_slice(&len.to_le_bytes());
    Ok(encoded(w.out))
}

/// Operation 23: isPlainNumber of each text in `t`, the texts joined by NUL, as a byte each (1 a plain number), which
/// is what formattedRows asks of each grid cell. A text holding a NUL makes more texts than `count`: the cells are then
/// the TypeScript's.
pub fn plain_flags(t: &str, count: f64) -> Result<Value, String> {
    let b = t.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(5 + count.clamp(0.0, 1e9) as usize);
    out.extend_from_slice(&[8, 0, 0, 0, 0]);
    let mut s = 0;
    loop {
        let e = match b[s..].iter().position(|&c| c == 0) {
            Some(k) => s + k,
            None => b.len(),
        };
        out.push(plain_number(&t[s..e]).is_some() as u8);
        if e == b.len() {
            break;
        }
        s = e + 1;
    }
    let n = out.len() - 5;
    if n as f64 != count {
        return Err(to_typescript("a text holding a NUL"));
    }
    out[1..5].copy_from_slice(&(n as u32).to_le_bytes());
    Ok(encoded(out))
}

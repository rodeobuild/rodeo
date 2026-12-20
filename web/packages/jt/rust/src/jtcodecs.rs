//! JT's integer codecs (../src/jtCodecs.ts) in Rust, step for step: the NULL, BITLENGTH, Huffman and arithmetic CDPs of JT 8,
//! the predictors that undo a list's residuals, and the bit readers they use. Values are f64 (JavaScript numbers), so the
//! arithmetic coder's divisions and bit operations give the same results on every input, degenerate ones included.

use crate::R;
use rodeo_format::js;
use std::collections::HashMap;

pub const CDP_NULL: u8 = 0;
pub const CDP_BITLENGTH: u8 = 1;
pub const CDP_HUFFMAN: u8 = 2;
pub const CDP_ARITHMETIC: u8 = 3;

/// The predictors a list's residuals are undone with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Predictor {
    Null,
    Lag1,
    Stride1,
    StripIndex,
}

/// A stream of bits, most significant first, over the bytes of a codetext.
pub struct JtBitReader<'a> {
    bytes: &'a [u8],
    pos: i64,
    bit_length: i64,
}

impl<'a> JtBitReader<'a> {
    pub fn new(bytes: &'a [u8], bit_length: i64) -> R<JtBitReader<'a>> {
        if bit_length > (bytes.len() as i64) * 8 {
            return Err("the JT codetext is shorter than its bit length".to_string());
        }
        Ok(JtBitReader { bytes, pos: 0, bit_length })
    }

    /// The bits read so far.
    pub fn position(&self) -> i64 {
        self.pos
    }

    /// The next `n` bits (0 to 32) as an unsigned number.
    pub fn read(&mut self, n: i64) -> R<u32> {
        if !(0..=32).contains(&n) {
            return Err(format!("a JT bit field of {n} bits"));
        }
        if self.pos + n > self.bit_length {
            return Err("the JT codetext ends early".to_string());
        }
        let mut v: u64 = 0;
        for _ in 0..n {
            let byte = self.bytes[(self.pos >> 3) as usize];
            let bit = (byte >> (7 - (self.pos & 7))) & 1;
            v = v * 2 + bit as u64;
            self.pos += 1;
        }
        Ok(v as u32)
    }

    /// The next `n` bits as a two's complement number of `n` bits (0 bits read as 0).
    pub fn read_signed(&mut self, n: i64) -> R<f64> {
        if n == 0 {
            return Ok(0.0);
        }
        let v = self.read(n)? as f64;
        let full = 2f64.powi(n as i32);
        let half = 2f64.powi((n - 1) as i32);
        Ok(if v >= half { v - full } else { v })
    }
}

/// The BITLENGTH codec: each value is a field of the current width, the width changing by two bits when the prefix says so.
pub fn decode_bitlength(bits: &mut JtBitReader) -> R<Vec<f64>> {
    let mut width: i64 = 0;
    let mut out: Vec<f64> = Vec::new();
    while bits.position() < bits.bit_length {
        if bits.read(1)? == 1 {
            let dir = bits.read(1)?;
            loop {
                width += if dir == 1 { 2 } else { -2 };
                if bits.read(1)? != dir {
                    break;
                }
            }
        }
        if !(0..=32).contains(&width) {
            return Err(format!("a JT bitlength field of {width} bits"));
        }
        out.push(bits.read_signed(width)?);
    }
    Ok(out)
}

/// Turns the residuals of a list back into its values, as JTReader's UnpackResiduals does.
pub fn unpack_residuals(residuals: &[f64], predictor: Predictor) -> Vec<f64> {
    let mut values: Vec<f64> = Vec::new();
    for i in 0..residuals.len() {
        if predictor == Predictor::Null || i < 4 {
            values.push(residuals[i]);
            continue;
        }
        let v1 = values[i - 1];
        let v2 = values[i - 2];
        let v4 = values[i - 4];
        let guess = match predictor {
            Predictor::Lag1 => v1,
            Predictor::Stride1 => v1 + (v1 - v2),
            _ => {
                if (v2 - v4).abs() < 8.0 {
                    v2 + (v2 - v4)
                } else {
                    v2 + 2.0
                }
            }
        };
        values.push(residuals[i] + guess);
    }
    values
}

/// The bit reader over a codetext's bytes, for the JT 8 probability tables (LSB-first fields are not used; MSB first, as the file).
struct FileBits<'a> {
    bytes: &'a [u8],
    bit: usize,
}

impl<'a> FileBits<'a> {
    /// The next `n` bits as an unsigned number (a JS number, so a field past 53 bits rounds as JavaScript does); zero bits read as zero.
    fn u(&mut self, n: i64) -> R<f64> {
        if n < 1 {
            return Ok(0.0);
        }
        let mut v = 0f64;
        for _ in 0..n {
            let byte = match self.bytes.get(self.bit >> 3) {
                Some(b) => *b,
                None => return Err("a JT probability table runs past the segment".to_string()),
            };
            v = v * 2.0 + ((byte >> (7 - (self.bit & 7))) & 1) as f64;
            self.bit += 1;
        }
        Ok(v)
    }

    /// The next `n` bits as two's complement.
    fn i(&mut self, n: i64) -> R<f64> {
        if n < 1 {
            return Ok(0.0);
        }
        let v = self.u(n)?;
        let full = 2f64.powi(n as i32);
        let half = 2f64.powi((n - 1) as i32);
        Ok(if v >= half { v - full } else { v })
    }

    /// The byte the next field starts at.
    fn aligned_byte(&self) -> usize {
        (self.bit + 7) / 8
    }
}

/// One entry of a JT 8 probability table.
#[derive(Clone, Debug)]
pub struct ProbEntry {
    pub symbol: f64,
    pub occurrence: f64,
    pub value: f64,
    pub next_context: f64,
}

/// A CDP reader's source: the bytes of the packet and where its next field starts.
pub struct CdpSource<'a> {
    pub bytes: &'a [u8],
    pub pos: usize,
}

fn i32_at(bytes: &[u8], pos: usize) -> i32 {
    let b = |i: usize| bytes.get(pos + i).copied().unwrap_or(0);
    i32::from_le_bytes([b(0), b(1), b(2), b(3)])
}

fn need(src: &CdpSource, n: u64) -> R<()> {
    if src.pos as u64 + n > src.bytes.len() as u64 {
        return Err("a JT compressed data packet runs past the segment".to_string());
    }
    Ok(())
}

/// The JT 8 probability tables of an Arithmetic or Huffman CDP (JTReader's ReadMk1 layout). The tables end on a byte boundary.
fn read_probability_tables(src: &mut CdpSource) -> R<Vec<Vec<ProbEntry>>> {
    let count = match src.bytes.get(src.pos) {
        Some(c) => *c as usize,
        None => return Err("a JT probability table count past the segment".to_string()),
    };
    src.pos += 1;
    let bytes = src.bytes;
    let mut bits = FileBits { bytes, bit: src.pos * 8 };
    let mut tables: Vec<Vec<ProbEntry>> = Vec::new();
    // symbol (as its f64 bits) -> value, from the first table; only lookups are made, never iterated
    let mut value_of_symbol: HashMap<u64, f64> = HashMap::new();
    for t in 0..count {
        let entries = bits.u(32)?;
        let symbol_bits = bits.u(6)? as i64;
        let occurrence_bits = bits.u(6)? as i64;
        let value_bits = if t == 0 { bits.u(6)? as i64 } else { 0 };
        let next_bits = bits.u(6)? as i64;
        let min_value = if t == 0 { bits.i(32)? } else { 0.0 };
        // An entry takes at least its widths in bits, so a table that declares more entries than the segment has bits for
        // runs past it; a table of zero-width entries is held to 65,536 (a real table has at most 64 symbols).
        let width = symbol_bits + occurrence_bits + value_bits + next_bits;
        let remaining = (bytes.len() as f64) * 8.0 - bits.bit as f64;
        let too_big = if width == 0 { entries > 65536.0 } else { entries * (width as f64) > remaining };
        if too_big {
            return Err("a JT probability table runs past the segment".to_string());
        }
        let mut table: Vec<ProbEntry> = Vec::new();
        let mut j = 0f64;
        while j < entries {
            let symbol = bits.u(symbol_bits)? - 2.0;
            let occurrence = bits.u(occurrence_bits)?;
            let mut value = bits.u(value_bits)? + min_value;
            let next_context = bits.u(next_bits)?;
            if t == 0 {
                value_of_symbol.insert(symbol.to_bits(), value);
            } else {
                match value_of_symbol.get(&symbol.to_bits()) {
                    Some(&v) => value = v,
                    None => return Err("a JT probability table entry with no value in the first table".to_string()),
                }
            }
            table.push(ProbEntry { symbol, occurrence, value, next_context });
            j += 1.0;
        }
        tables.push(table);
    }
    src.pos = bits.aligned_byte();
    Ok(tables)
}

/// The codetext bits of a CDP: MSB first, read 32 at a time with zero bits past its end.
pub struct CodeTextBits<'a> {
    reader: JtBitReader<'a>,
    bit_length: i64,
    read_: i64,
}

impl<'a> CodeTextBits<'a> {
    pub fn new(bytes: &'a [u8], bit_length: i64) -> R<CodeTextBits<'a>> {
        Ok(CodeTextBits { reader: JtBitReader::new(bytes, bit_length)?, bit_length, read_: 0 })
    }

    /// Up to 32 more bits, left-justified in a 32-bit word, and how many were real.
    fn next(&mut self) -> R<(u32, i64)> {
        let n = 32.min(self.bit_length - self.read_);
        if n <= 0 {
            return Ok((0, 0));
        }
        let mut word = self.reader.read(n)?;
        if n < 32 {
            word <<= 32 - n;
        }
        self.read_ += n;
        Ok((word, n))
    }
}

#[derive(Clone)]
struct HuffNode {
    count: f64,
    symbol: f64,
    value: f64,
    left: Option<usize>,
    right: Option<usize>,
}

/// A min-heap by count, with the same sift steps as svr2kos2's HuffmanHeap, so ties give the same tree. The nodes live in
/// `nodes`; the heap holds their indices.
struct HuffHeap {
    nodes: Vec<HuffNode>,
    heap: Vec<usize>,
}

impl HuffHeap {
    fn add(&mut self, node: HuffNode) {
        let node_count = node.count;
        self.nodes.push(node);
        let idx = self.nodes.len() - 1;
        self.heap.push(idx);
        let mut i = self.heap.len();
        while i != 1 && self.nodes[self.heap[(i >> 1) - 1]].count > node_count {
            self.heap[i - 1] = self.heap[(i >> 1) - 1];
            i >>= 1;
        }
        self.heap[i - 1] = idx;
    }

    fn top(&mut self) -> Option<usize> {
        if self.heap.is_empty() {
            return None;
        }
        let t = self.heap[0];
        self.remove();
        Some(t)
    }

    fn remove(&mut self) {
        if self.heap.is_empty() {
            return;
        }
        let mut size = self.heap.len();
        let y = self.heap[size - 1];
        let y_count = self.nodes[y].count;
        let mut i: usize = 1;
        let mut ci: usize = 2;
        size -= 1;
        while ci <= size {
            if ci < size && self.nodes[self.heap[ci - 1]].count > self.nodes[self.heap[ci]].count {
                ci += 1;
            }
            if y_count < self.nodes[self.heap[ci - 1]].count {
                break;
            }
            self.heap[i - 1] = self.heap[ci - 1];
            i = ci;
            ci *= 2;
        }
        self.heap[i - 1] = y;
        self.heap.pop();
    }
}

/// The Huffman tree of one table: its leaves are the entries, joined two at a time, smallest counts first.
struct HuffTree {
    nodes: Vec<HuffNode>,
    root: usize,
}

fn build_huffman_tree(table: &[ProbEntry]) -> R<HuffTree> {
    let mut heap = HuffHeap { nodes: Vec::new(), heap: Vec::new() };
    for e in table {
        heap.add(HuffNode { count: e.occurrence, symbol: e.symbol, value: e.value, left: None, right: None });
    }
    while heap.heap.len() > 1 {
        let a = heap.top().expect("two nodes to join");
        let b = heap.top().expect("two nodes to join");
        let count = heap.nodes[a].count + heap.nodes[b].count;
        heap.add(HuffNode { count, symbol: 0.0, value: 0.0, left: Some(a), right: Some(b) });
    }
    match heap.top() {
        Some(root) => Ok(HuffTree { nodes: heap.nodes, root }),
        None => Err("a JT Huffman table with no entries".to_string()),
    }
}

fn finish_huffman(out: Vec<f64>, value_count: i64) -> R<Vec<f64>> {
    if out.len() as i64 != value_count {
        return Err(format!("a JT Huffman codetext gave {} values, not {}", out.len(), value_count));
    }
    Ok(out)
}

/// The Huffman CDP's symbols (JT 8, codec type 2): a set bit goes left and a clear bit right, from the root.
fn huffman_symbols(tables: &[Vec<ProbEntry>], code_text: &[u8], bit_length: i64, oob: &[f64], value_count: i64) -> R<Vec<f64>> {
    if tables.len() != 1 {
        return Err("a JT Huffman CDP with more than one probability table is not read".to_string());
    }
    let tree = build_huffman_tree(&tables[0])?;
    let root = &tree.nodes[tree.root];
    if root.left.is_none() || root.right.is_none() {
        return Err("a JT Huffman CDP with a single symbol is not read".to_string());
    }
    let mut reader = JtBitReader::new(code_text, bit_length)?;
    let mut out: Vec<f64> = Vec::new();
    let mut oob_at = 0usize;
    while reader.position() < bit_length {
        let mut node = tree.root;
        loop {
            let (l, r) = match (tree.nodes[node].left, tree.nodes[node].right) {
                (Some(l), Some(r)) => (l, r),
                _ => break,
            };
            if reader.position() >= bit_length {
                return finish_huffman(out, value_count);
            }
            node = if reader.read(1)? == 1 { l } else { r };
        }
        let leaf = &tree.nodes[node];
        if leaf.symbol == -2.0 {
            if oob_at >= oob.len() {
                return Err("a JT Huffman CDP with no out-of-band values left".to_string());
            }
            out.push(oob[oob_at]);
            oob_at += 1;
        } else {
            out.push(leaf.value);
        }
        if out.len() as i64 > value_count {
            return Err(format!("a JT Huffman codetext gave more than {value_count} values"));
        }
    }
    finish_huffman(out, value_count)
}

/// One table's lists for the arithmetic coder: its entries by cumulative count (keyed by the last count each reaches),
/// sorted by that key, and the total.
struct Lists {
    lists: Vec<Vec<(f64, usize)>>,
    totals: Vec<f64>,
}

/// The arithmetic CDP's symbols (JT 8, codec type 3): a 16-bit range coder over the codetext, its symbol ranges taken from the
/// current probability table by cumulative occurrence, and each entry's next table chosen as the symbols go. Follows
/// svr2kos2 (MIT) Codec/ArithmeticDecoder.cs. All the arithmetic is in f64, as JavaScript does it.
pub fn arithmetic_symbols(
    tables: &[Vec<ProbEntry>],
    bits: &mut CodeTextBits,
    oob: &[f64],
    symbol_count: i64,
    value_count: i64,
) -> R<Vec<f64>> {
    if symbol_count > 0 && tables.is_empty() {
        return Err("a JT arithmetic CDP with no probability table".to_string());
    }
    let mut lists = Lists { lists: Vec::new(), totals: Vec::new() };
    for table in tables {
        let mut acc = 0f64;
        let mut list: Vec<(f64, usize)> = Vec::new();
        for (j, e) in table.iter().enumerate() {
            acc += e.occurrence;
            list.push((acc - 1.0, j));
        }
        list.sort_by(|a, b| a.0.total_cmp(&b.0));
        lists.lists.push(list);
        lists.totals.push(acc);
    }

    let mut code: f64;
    let mut low: f64 = 0.0;
    let mut high: f64 = 0xffff as f64;
    let mut chunk = bits.next()?;
    let mut bit_buffer: u32 = chunk.0;
    let mut bit_count: i64 = chunk.1;
    code = ((bit_buffer >> 16) & 0xffff) as f64;
    bit_buffer <<= 16;
    bit_count -= 16;

    let mut out: Vec<f64> = Vec::new();
    let mut oob_at = 0usize;
    let mut ctx: f64 = 0.0;
    let mut past_end: i64 = 0;
    let mut idle: i64 = 0;
    let mut i: i64 = 0;
    while i < symbol_count {
        if ctx >= tables.len() as f64 {
            return Err("a JT arithmetic CDP whose next table is past its tables".to_string());
        }
        let c = ctx as usize;
        let total = lists.totals[c];
        let rescaled = (((code - low + 1.0) * total - 1.0) / (high - low + 1.0)).trunc();
        // the first entry whose cumulative key is past rescaled - 1
        let list = &lists.lists[c];
        let mut lo = 0usize;
        let mut hi = list.len();
        while lo < hi {
            let mid = (lo + hi) >> 1;
            if list[mid].0 <= rescaled - 1.0 {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        if lo >= list.len() {
            return Err("a JT arithmetic CDP whose code is past its table".to_string());
        }
        let (key, entry_at) = list[lo];
        let entry = &tables[c][entry_at];
        let r_low = key + 1.0 - entry.occurrence;
        let r_high = key + 1.0;
        let (symbol, value, next_context) = (entry.symbol, entry.value, entry.next_context);

        let range = high - low + 1.0;
        high = low + ((range * r_high) / total).trunc() - 1.0;
        low = low + ((range * r_low) / total).trunc();

        let mut shifts: i64 = 0;
        loop {
            let hi32 = js::to_int32(high);
            let lo32 = js::to_int32(low);
            if (!(hi32 ^ lo32)) & 0x8000 != 0 {
                // the top bits agree: shift them out
            } else if (lo32 & 0x4000) != 0 && (hi32 & 0x4000) == 0 {
                code = (js::to_int32(code) ^ 0x4000) as f64;
                low = (lo32 & 0x3fff) as f64;
                high = (hi32 | 0x4000) as f64;
            } else {
                break;
            }
            low = (((js::to_int32(low)) << 1) & 0xffff) as f64;
            high = (((js::to_int32(high)) << 1 | 1) & 0xffff) as f64;
            code = (((js::to_int32(code)) << 1) & 0xffff) as f64;
            if bit_count == 0 {
                chunk = bits.next()?;
                bit_buffer = chunk.0;
                bit_count = chunk.1;
            }
            if bit_count <= 0 {
                past_end += 1;
                if past_end > 256 {
                    return Err("a JT arithmetic codetext ends early".to_string());
                }
            }
            code = (js::to_int32(code) | (((bit_buffer >> 31) & 1) as i32)) as f64;
            bit_buffer <<= 1;
            bit_count -= 1;
            shifts += 1;
        }

        let mut emitted = false;
        if symbol != -2.0 || ctx <= 0.0 {
            emitted = true;
            if symbol == -2.0 {
                if oob_at >= oob.len() {
                    return Err("a JT arithmetic CDP with no out-of-band values left".to_string());
                }
                out.push(oob[oob_at]);
                oob_at += 1;
            } else {
                out.push(value);
            }
            if out.len() as i64 > value_count {
                return Err(format!("a JT arithmetic codetext gave more than {value_count} values"));
            }
        }
        idle = if emitted || shifts > 0 { 0 } else { idle + 1 };
        if idle > 1 << 20 {
            return Err("a JT arithmetic codetext makes no progress".to_string());
        }
        ctx = next_context;
        i += 1;
    }
    if out.len() as i64 != value_count {
        return Err(format!("a JT arithmetic codetext gave {} values, not {}", out.len(), value_count));
    }
    Ok(out)
}

/// Reads one Int32 CDP from `src` (its codec type, then the codec's fields), returning its symbols.
pub fn read_cdp(src: &mut CdpSource) -> R<Vec<f64>> {
    need(src, 1)?;
    let codec = src.bytes[src.pos];
    src.pos += 1;
    if codec == CDP_NULL {
        need(src, 4)?;
        let count = i32_at(src.bytes, src.pos) as i64;
        src.pos += 4;
        if count < 0 {
            return Err("a JT compressed data packet with a negative count".to_string());
        }
        need(src, count as u64 * 4)?;
        let mut out: Vec<f64> = Vec::new();
        for _ in 0..count {
            out.push(i32_at(src.bytes, src.pos) as f64);
            src.pos += 4;
        }
        return Ok(out);
    }
    if codec != CDP_BITLENGTH && codec != CDP_HUFFMAN && codec != CDP_ARITHMETIC {
        return Err(format!("the JT codec type {codec} is not read"));
    }
    let mut tables: Option<Vec<Vec<ProbEntry>>> = None;
    let mut oob: Vec<f64> = Vec::new();
    if codec != CDP_BITLENGTH {
        tables = Some(read_probability_tables(src)?);
        need(src, 4)?;
        let oob_count = i32_at(src.bytes, src.pos);
        src.pos += 4;
        if oob_count > 0 {
            oob = read_cdp(src)?;
        }
    }
    need(src, 12)?;
    let code_text_length = i32_at(src.bytes, src.pos) as i64;
    let value_count = i32_at(src.bytes, src.pos + 4) as i64;
    src.pos += 8;
    let mut symbol_count = value_count;
    if let Some(t) = &tables {
        if t.len() > 1 {
            need(src, 4)?;
            symbol_count = i32_at(src.bytes, src.pos) as i64;
            src.pos += 4;
        }
    }
    need(src, 4)?;
    let words = i32_at(src.bytes, src.pos) as i64;
    src.pos += 4;
    // The codetext is stored as 32-bit little-endian words; read it as big-endian bytes, so its bits run from the top of each word.
    if !(0..=1 << 26).contains(&words) {
        return Err("a JT codetext of an impossible size".to_string());
    }
    need(src, words as u64 * 4)?;
    let mut code_text = vec![0u8; (words * 4) as usize];
    for i in 0..words as usize {
        for b in 0..4 {
            code_text[i * 4 + b] = src.bytes[src.pos + i * 4 + 3 - b];
        }
    }
    src.pos += words as usize * 4;
    if code_text_length > code_text.len() as i64 * 8 {
        return Err("a JT codetext shorter than its bit length".to_string());
    }
    let symbols = if codec == CDP_BITLENGTH {
        decode_bitlength(&mut JtBitReader::new(&code_text, code_text_length)?)?
    } else if codec == CDP_HUFFMAN {
        huffman_symbols(tables.as_deref().unwrap_or(&[]), &code_text, code_text_length, &oob, value_count)?
    } else {
        let mut bits = CodeTextBits::new(&code_text, code_text_length)?;
        arithmetic_symbols(tables.as_deref().unwrap_or(&[]), &mut bits, &oob, symbol_count, value_count)?
    };
    if symbols.len() as i64 != value_count {
        return Err(format!("a JT bitlength codetext gave {} values, not {}", symbols.len(), value_count));
    }
    Ok(symbols)
}

/// A list of values as a CDP with the predictor undone.
pub fn read_vec(src: &mut CdpSource, predictor: Predictor) -> R<Vec<f64>> {
    Ok(unpack_residuals(&read_cdp(src)?, predictor))
}

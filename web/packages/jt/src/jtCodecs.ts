// JT's integer codecs, the reading side (no DOM). An Int32 Compressed Data Packet (CDP) holds a list of
// integers as a codec type byte and that codec's data: the NULL codec stores them as they are, the BITLENGTH
// codec packs each in a field as wide as the last one (the width moves by two bits, with a prefix code for
// each change). The JT 8 layout is read here; the Huffman and arithmetic codecs (JT 8 with probability
// contexts, JT 9 and 10) are refused, so a shape that needs them is counted as skipped by the reader.
//
// The bit order and the BITLENGTH prefix code follow JT File Format Reference rev B section 13.2.2 (JT 10.0),
// whose example prefixes the decoder is checked against; the codec layout follows the MIT-licensed JTReader by
// svr2kos2 (web/public/licences/jtreader-svr2kos2.txt), codec/Int32CDP.cs and codec/BitlengthDecoder.cs, read
// as facts and not copied line for line.

/** The codec types a CDP's first byte names: NULL, BITLENGTH, HUFFMAN, ARITHMETIC (JTReader's numbering). */
export const CDP_NULL = 0;
export const CDP_BITLENGTH = 1;
export const CDP_HUFFMAN = 2;
export const CDP_ARITHMETIC = 3;

/** A stream of bits, most significant bit first, over the bytes of a codetext (its 32-bit words in big-endian order). */
export class JtBitReader {
  private pos = 0;
  constructor(private readonly bytes: Uint8Array, readonly bitLength: number) {
    if (bitLength > bytes.length * 8) throw new Error("the JT codetext is shorter than its bit length");
  }

  /** The bits read so far. */
  get position(): number {
    return this.pos;
  }

  /** The next `n` bits (0 to 32) as an unsigned number. */
  read(n: number): number {
    if (n < 0 || n > 32) throw new Error(`a JT bit field of ${n} bits`);
    if (this.pos + n > this.bitLength) throw new Error("the JT codetext ends early");
    let v = 0;
    for (let i = 0; i < n; i++) {
      const bit = (this.bytes[this.pos >> 3] >> (7 - (this.pos & 7))) & 1;
      v = v * 2 + bit;
      this.pos++;
    }
    return v;
  }

  /** The next `n` bits as a two's complement number of `n` bits (0 bits read as 0). */
  readSigned(n: number): number {
    if (n === 0) return 0;
    const v = this.read(n);
    return v >= 2 ** (n - 1) ? v - 2 ** n : v;
  }
}

/**
 * The BITLENGTH codec: each value is a field of the current width, the width changing by two bits when the
 * prefix says so. A `0` bit keeps the width; a `1` bit then one or more bits of the same direction (1 wider, 0
 * narrower) end in the opposite bit. A width of 0 bits is the value 0 with no bits read.
 */
export function decodeBitlength(bits: JtBitReader): number[] {
  let width = 0;
  const out: number[] = [];
  while (bits.position < bits.bitLength) {
    if (bits.read(1) === 1) {
      const dir = bits.read(1);
      do {
        width += dir === 1 ? 2 : -2;
      } while (bits.read(1) === dir);
    }
    if (width < 0 || width > 32) throw new Error(`a JT bitlength field of ${width} bits`);
    out.push(bits.readSigned(width));
  }
  return out;
}

/** The predictors a list's residuals are undone with: each value is its residual plus a guess from earlier values. */
export type JtPredictor = "null" | "lag1" | "stride1" | "stripIndex";

/**
 * Turns the residuals of a list back into its values, the way JTReader's UnpackResiduals does: the first four
 * are taken as they are, and each later one is its residual plus the predictor's guess from the values before it.
 */
export function unpackResiduals(residuals: readonly number[], predictor: JtPredictor): number[] {
  const values: number[] = [];
  for (let i = 0; i < residuals.length; i++) {
    if (predictor === "null" || i < 4) {
      values.push(residuals[i]);
      continue;
    }
    const v1 = values[i - 1];
    const v2 = values[i - 2];
    const v4 = values[i - 4];
    let guess: number;
    if (predictor === "lag1") guess = v1;
    else if (predictor === "stride1") guess = v1 + (v1 - v2);
    else guess = Math.abs(v2 - v4) < 8 ? v2 + (v2 - v4) : v2 + 2;
    values.push(residuals[i] + guess);
  }
  return values;
}

/** The stride-1 unpacking the tri-strip's primitive list uses. */
export function unpackStride1(residuals: readonly number[]): number[] {
  return unpackResiduals(residuals, "stride1");
}

/** A CDP reader's source: the bytes of the packet and where its next field starts. */
export interface CdpSource {
  readonly bytes: Uint8Array;
  /** where the next field starts */
  pos: number;
}

function i32At(bytes: Uint8Array, pos: number): number {
  return bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 24);
}

/** Bits read from the file itself, most significant first, from a byte position (the JT 8 probability tables). */
class FileBits {
  bit: number;
  constructor(private readonly bytes: Uint8Array, startByte: number) {
    this.bit = startByte * 8;
  }
  /** The next `n` bits as an unsigned number; zero bits read as zero. */
  u(n: number): number {
    if (n < 1) return 0;
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.bytes[this.bit >> 3];
      if (byte === undefined) throw new Error("a JT probability table runs past the segment");
      v = v * 2 + ((byte >> (7 - (this.bit & 7))) & 1);
      this.bit++;
    }
    return v;
  }
  /** The next `n` bits as two's complement. */
  i(n: number): number {
    if (n < 1) return 0;
    const v = this.u(n);
    return v >= 2 ** (n - 1) ? v - 2 ** n : v;
  }
  /** The byte the next field starts at: the rest of the current byte is skipped, as the file's alignment bits say. */
  alignedByte(): number {
    return Math.ceil(this.bit / 8);
  }
}

/** One entry of a JT 8 probability table: a symbol, how often it occurs, the value it stands for, and the next table. */
export interface ProbEntry {
  symbol: number;
  occurrence: number;
  value: number;
  nextContext: number;
}

/**
 * The JT 8 probability tables of an Arithmetic or Huffman CDP (the reader JTReader calls ReadMk1, with the layout it
 * uses). Each table has a count of entries, symbol, occurrence and value bit widths, and a next-table width; the
 * first table gives the value width and the minimum value, and later tables take their values from the first table's
 * symbols. Symbols are stored as their code less two, so -2 is the escape (out-of-band) symbol. The fields follow
 * svr2kos2 (MIT) Codec/Int32CDP.cs ReadMk1 and Int32ProbabilityContextTableEntry. The tables end on a byte boundary.
 */
function readProbabilityTables(src: CdpSource): ProbEntry[][] {
  const count = src.bytes[src.pos];
  if (count === undefined) throw new Error("a JT probability table count past the segment");
  src.pos++;
  const bits = new FileBits(src.bytes, src.pos);
  const tables: ProbEntry[][] = [];
  const valueOfSymbol = new Map<number, number>();
  for (let t = 0; t < count; t++) {
    const entries = bits.u(32);
    const symbolBits = bits.u(6);
    const occurrenceBits = bits.u(6);
    const valueBits = t === 0 ? bits.u(6) : 0;
    const nextBits = bits.u(6);
    const minValue = t === 0 ? bits.i(32) : 0;
    // An entry takes at least its widths in bits, so a table that declares more entries than the segment has bits for
    // runs past it; a table of zero-width entries is held to 65,536 (a real table has at most 64 symbols).
    const width = symbolBits + occurrenceBits + valueBits + nextBits;
    if (width === 0 ? entries > 65536 : entries * width > src.bytes.length * 8 - bits.bit) {
      throw new Error("a JT probability table runs past the segment");
    }
    const table: ProbEntry[] = [];
    for (let j = 0; j < entries; j++) {
      const symbol = bits.u(symbolBits) - 2;
      const occurrence = bits.u(occurrenceBits);
      let value = bits.u(valueBits) + minValue;
      const nextContext = bits.u(nextBits);
      if (t === 0) {
        valueOfSymbol.set(symbol, value);
      } else {
        const v = valueOfSymbol.get(symbol);
        if (v === undefined) throw new Error("a JT probability table entry with no value in the first table");
        value = v;
      }
      table.push({ symbol, occurrence, value, nextContext });
    }
    tables.push(table);
  }
  src.pos = bits.alignedByte();
  return tables;
}

/** The codetext bits of a CDP: MSB first, read 32 at a time with zero bits past its end (as svr2kos2's driver does). */
export class CodeTextBits {
  private readonly reader: JtBitReader;
  private read_ = 0;
  constructor(bytes: Uint8Array, readonly bitLength: number) {
    this.reader = new JtBitReader(bytes, bitLength);
  }
  /** Up to 32 more bits, left-justified in a 32-bit word, and how many were real. */
  next(): { word: number; bits: number } {
    const n = Math.min(32, this.bitLength - this.read_);
    if (n <= 0) return { word: 0, bits: 0 };
    let word = this.reader.read(n);
    if (n < 32) word = word * 2 ** (32 - n);
    this.read_ += n;
    return { word, bits: n };
  }
}

/** The Huffman tree node: a leaf has a symbol and value; an inner node has a left and right child. */
interface HuffNode {
  count: number;
  symbol: number;
  value: number;
  left?: HuffNode;
  right?: HuffNode;
}

/** A min-heap by count, with the same sift steps as svr2kos2's HuffmanHeap, so ties give the same tree. */
class HuffHeap {
  heap: HuffNode[] = [];
  add(node: HuffNode): void {
    this.heap.push(node);
    let i = this.heap.length;
    while (i !== 1 && this.heap[(i >> 1) - 1].count > node.count) {
      this.heap[i - 1] = this.heap[(i >> 1) - 1];
      i = i >> 1;
    }
    this.heap[i - 1] = node;
  }
  top(): HuffNode | undefined {
    if (this.heap.length === 0) return undefined;
    const t = this.heap[0];
    this.remove();
    return t;
  }
  private remove(): void {
    if (this.heap.length === 0) return;
    let size = this.heap.length;
    const y = this.heap[size - 1];
    let i = 1;
    let ci = 2;
    size -= 1;
    while (ci <= size) {
      if (ci < size && this.heap[ci - 1].count > this.heap[ci].count) ci += 1;
      if (y.count < this.heap[ci - 1].count) break;
      this.heap[i - 1] = this.heap[ci - 1];
      i = ci;
      ci *= 2;
    }
    this.heap[i - 1] = y;
    this.heap.pop();
  }
}

/** The Huffman tree of one table: its leaves are the entries, joined two at a time, smallest counts first. */
function buildHuffmanTree(table: ProbEntry[]): HuffNode {
  const heap = new HuffHeap();
  for (const e of table) heap.add({ count: e.occurrence, symbol: e.symbol, value: e.value });
  while (heap.heap.length > 1) {
    const a = heap.top() as HuffNode;
    const b = heap.top() as HuffNode;
    heap.add({ count: a.count + b.count, symbol: 0, value: 0, left: a, right: b });
  }
  const root = heap.top();
  if (!root) throw new Error("a JT Huffman table with no entries");
  return root;
}

/**
 * The Huffman CDP's symbols (JT 8, codec type 2). A set bit goes left and a clear bit right, from the root, and a leaf
 * gives its value (or the next out-of-band value when its symbol is the escape). Only one table is read here: a
 * CDP with more than one table is refused, because the order its tables are used in is not settled from the facts.
 */
function huffmanSymbols(tables: ProbEntry[][], codeText: Uint8Array, bitLength: number, oob: number[], valueCount: number): number[] {
  if (tables.length !== 1) throw new Error("a JT Huffman CDP with more than one probability table is not read");
  const root = buildHuffmanTree(tables[0]);
  if (!root.left || !root.right) throw new Error("a JT Huffman CDP with a single symbol is not read");
  const reader = new JtBitReader(codeText, bitLength);
  const out: number[] = [];
  let oobAt = 0;
  // Symbols come one after another; a symbol cut off by the end of the codetext is left out, as svr2kos2 does.
  while (reader.position < bitLength) {
    let node: HuffNode = root;
    while (node.left && node.right) {
      if (reader.position >= bitLength) return finishHuffman(out, valueCount);
      node = reader.read(1) === 1 ? node.left : node.right;
    }
    if (node.symbol === -2) {
      if (oobAt >= oob.length) throw new Error("a JT Huffman CDP with no out-of-band values left");
      out.push(oob[oobAt++]);
    } else {
      out.push(node.value);
    }
    if (out.length > valueCount) throw new Error(`a JT Huffman codetext gave more than ${valueCount} values`);
  }
  return finishHuffman(out, valueCount);
}

function finishHuffman(out: number[], valueCount: number): number[] {
  if (out.length !== valueCount) throw new Error(`a JT Huffman codetext gave ${out.length} values, not ${valueCount}`);
  return out;
}

/**
 * The arithmetic CDP's symbols (JT 8, codec type 3): a 16-bit range coder over the codetext, its symbol ranges
 * taken from the current probability table by cumulative occurrence, and each entry's next table chosen as the
 * symbols go. Escape symbols found in a table after the first are not emitted (svr2kos2 does the same). Follows
 * svr2kos2 (MIT) Codec/ArithmeticDecoder.cs.
 */
export function arithmeticSymbols(tables: ProbEntry[][], bits: CodeTextBits, oob: number[], symbolCount: number, valueCount: number): number[] {
  if (symbolCount > 0 && tables.length === 0) throw new Error("a JT arithmetic CDP with no probability table");
  // Per table: the cumulative counts (keyed by the last count each entry reaches), sorted by that key, and the total.
  const lists: { key: number; entry: number }[][] = [];
  const totals: number[] = [];
  for (const table of tables) {
    let acc = 0;
    const list: { key: number; entry: number }[] = [];
    table.forEach((e, j) => {
      acc += e.occurrence;
      list.push({ key: acc - 1, entry: j });
    });
    list.sort((a, b) => a.key - b.key);
    lists.push(list);
    totals.push(acc);
  }
  const entryFor = (ctx: number, rescaled: number): { entry: ProbEntry; low: number; high: number; total: number } => {
    const list = lists[ctx];
    // The first entry whose cumulative key is past rescaled - 1.
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].key <= rescaled - 1) lo = mid + 1;
      else hi = mid;
    }
    if (lo >= list.length) throw new Error("a JT arithmetic CDP whose code is past its table");
    const { key, entry } = list[lo];
    const e = tables[ctx][entry];
    return { entry: e, low: key + 1 - e.occurrence, high: key + 1, total: totals[ctx] };
  };

  let code = 0;
  let low = 0;
  let high = 0xffff;
  let chunk = bits.next();
  let bitBuffer = chunk.word;
  let bitCount = chunk.bits;
  code = (bitBuffer >>> 16) & 0xffff;
  bitBuffer = (bitBuffer << 16) >>> 0;
  bitCount -= 16;

  const out: number[] = [];
  let oobAt = 0;
  let ctx = 0;
  // A coder reads at most its window past the codetext's end (16 bits to start, and the encoder's flush after them), so
  // zero bits shifted in past the end are counted and a run of 256 is a damaged codetext, not a longer one.
  let pastEnd = 0;
  // Symbols that take no bits and give no value (an escape in a later table) cannot run on: 2^20 in a row is a damaged table.
  let idle = 0;
  for (let i = 0; i < symbolCount; i++) {
    if (ctx >= tables.length) throw new Error("a JT arithmetic CDP whose next table is past its tables");
    const rescaled = Math.trunc(((code - low + 1) * totals[ctx] - 1) / (high - low + 1));
    const { entry, low: rLow, high: rHigh, total } = entryFor(ctx, rescaled);
    const range = high - low + 1;
    high = low + Math.trunc((range * rHigh) / total) - 1;
    low = low + Math.trunc((range * rLow) / total);
    let shifts = 0;
    for (;;) {
      if (((~(high ^ low)) & 0x8000) !== 0) {
        // the top bits agree: shift them out
      } else if ((low & 0x4000) !== 0 && (high & 0x4000) === 0) {
        code ^= 0x4000;
        low &= 0x3fff;
        high |= 0x4000;
      } else {
        break;
      }
      low = (low << 1) & 0xffff;
      high = ((high << 1) | 1) & 0xffff;
      code = (code << 1) & 0xffff;
      if (bitCount === 0) {
        chunk = bits.next();
        bitBuffer = chunk.word;
        bitCount = chunk.bits;
      }
      if (bitCount <= 0 && ++pastEnd > 256) throw new Error("a JT arithmetic codetext ends early");
      code |= (bitBuffer >>> 31) & 1;
      bitBuffer = (bitBuffer << 1) >>> 0;
      bitCount--;
      shifts++;
    }
    let emitted = false;
    if (entry.symbol !== -2 || ctx <= 0) {
      emitted = true;
      if (entry.symbol === -2) {
        if (oobAt >= oob.length) throw new Error("a JT arithmetic CDP with no out-of-band values left");
        out.push(oob[oobAt++]);
      } else {
        out.push(entry.value);
      }
      if (out.length > valueCount) throw new Error(`a JT arithmetic codetext gave more than ${valueCount} values`);
    }
    idle = emitted || shifts > 0 ? 0 : idle + 1;
    if (idle > 1 << 20) throw new Error("a JT arithmetic codetext makes no progress");
    ctx = entry.nextContext;
  }
  if (out.length !== valueCount) throw new Error(`a JT arithmetic codetext gave ${out.length} values, not ${valueCount}`);
  return out;
}

/**
 * Reads one Int32 CDP from `src` (its codec type, then the codec's fields), returning its symbols. The NULL, BITLENGTH,
 * Huffman and arithmetic codecs of JT 8 are read; the others throw, so the caller can count the shape as skipped.
 */
export function readCdp(src: CdpSource): number[] {
  const need = (n: number): void => {
    if (src.pos + n > src.bytes.length) throw new Error("a JT compressed data packet runs past the segment");
  };
  need(1);
  const codec = src.bytes[src.pos++];
  if (codec === CDP_NULL) {
    need(4);
    const count = i32At(src.bytes, src.pos);
    src.pos += 4;
    if (count < 0) throw new Error("a JT compressed data packet with a negative count");
    need(count * 4);
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      out.push(i32At(src.bytes, src.pos));
      src.pos += 4;
    }
    return out;
  }
  if (codec !== CDP_BITLENGTH && codec !== CDP_HUFFMAN && codec !== CDP_ARITHMETIC) {
    throw new Error(`the JT codec type ${codec} is not read`);
  }
  let tables: ProbEntry[][] | undefined;
  let oob: number[] = [];
  if (codec !== CDP_BITLENGTH) {
    tables = readProbabilityTables(src);
    need(4);
    const oobCount = i32At(src.bytes, src.pos);
    src.pos += 4;
    if (oobCount > 0) oob = readCdp(src);
  }
  need(12);
  const codeTextLength = i32At(src.bytes, src.pos);
  const valueCount = i32At(src.bytes, src.pos + 4);
  src.pos += 8;
  let symbolCount = valueCount;
  if (tables && tables.length > 1) {
    need(4);
    symbolCount = i32At(src.bytes, src.pos);
    src.pos += 4;
  }
  need(4);
  const words = i32At(src.bytes, src.pos);
  src.pos += 4;
  // The codetext is stored as 32-bit little-endian words; read it as big-endian bytes, so its bits run from the top of each word.
  if (words < 0 || words > 1 << 26) throw new Error("a JT codetext of an impossible size");
  need(words * 4);
  const codeText = new Uint8Array(words * 4);
  for (let i = 0; i < words; i++) {
    for (let b = 0; b < 4; b++) codeText[i * 4 + b] = src.bytes[src.pos + i * 4 + 3 - b];
  }
  src.pos += words * 4;
  if (codeTextLength > codeText.length * 8) throw new Error("a JT codetext shorter than its bit length");
  const bits = new CodeTextBits(codeText, codeTextLength);
  let symbols: number[];
  if (codec === CDP_BITLENGTH) {
    symbols = decodeBitlength(new JtBitReader(codeText, codeTextLength));
  } else if (codec === CDP_HUFFMAN) {
    symbols = huffmanSymbols(tables as ProbEntry[][], codeText, codeTextLength, oob, valueCount);
  } else {
    symbols = arithmeticSymbols(tables as ProbEntry[][], bits, oob, symbolCount, valueCount);
  }
  if (symbols.length !== valueCount) throw new Error(`a JT bitlength codetext gave ${symbols.length} values, not ${valueCount}`);
  return symbols;
}

/** A list of values as a CDP with the predictor undone: the reference's VecI32 and VecU32 with a predictor. */
export function readVec(src: CdpSource, predictor: JtPredictor): number[] {
  return unpackResiduals(readCdp(src), predictor);
}

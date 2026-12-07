// Huffman-coded JBIG2 (ITU-T T.88 Annex B and the Huffman forms of Annexes 6.4, 6.5 and 7.4): the standard code
// tables B.1 to B.15, the code table a segment of type 53 gives (B.2), the assignment of codes from prefix
// lengths (B.3), and the MSB-first bit reader the Huffman segments read from. pdfJbig2.ts decodes the segments
// with these; nothing here knows about regions or bitmaps.

/** Bad or cut-short data in a segment: the segment is counted as damaged by the caller. */
export class DataError extends Error {}

/** The kind of a code table line: a value, the lower range (value = low minus the offset), the upper range or out-of-band. */
type LineKind = "value" | "lower" | "upper" | "oob";

interface Line {
  prefLen: number;
  rangeLen: number;
  rangeLow: number;
  kind: LineKind;
}

// The standard Huffman tables B.1 to B.15 of T.88 Annex B, as (PREFLEN, RANGELEN, RANGELOW) lines in the
// standard's order. A line with PREFLEN 0 is not a code (the standard's placeholder for a range that is
// not used). The flag says whether the table's last line is the out-of-band value.
export const STANDARD_TABLES: { oob: boolean; lines: readonly (readonly [number, number, number])[] }[] = [
  // index 0 is unused, so that the table numbers are the standard's
  { oob: false, lines: [] },
  // Table B.1
  { oob: false, lines: [[1, 4, 0], [2, 8, 16], [3, 16, 272], [0, 32, -1], [3, 32, 65808]] },
  // Table B.2
  { oob: true, lines: [[1, 0, 0], [2, 0, 1], [3, 0, 2], [4, 3, 3], [5, 6, 11], [0, 32, -1], [6, 32, 75], [6, 0, 0]] },
  // Table B.3
  { oob: true, lines: [[8, 8, -256], [1, 0, 0], [2, 0, 1], [3, 0, 2], [4, 3, 3], [5, 6, 11], [8, 32, -257], [7, 32, 75], [6, 0, 0]] },
  // Table B.4
  { oob: false, lines: [[1, 0, 1], [2, 0, 2], [3, 0, 3], [4, 3, 4], [5, 6, 12], [0, 32, -1], [5, 32, 76]] },
  // Table B.5
  { oob: false, lines: [[7, 8, -255], [1, 0, 1], [2, 0, 2], [3, 0, 3], [4, 3, 4], [5, 6, 12], [7, 32, -256], [6, 32, 76]] },
  // Table B.6
  { oob: false, lines: [[5, 10, -2048], [4, 9, -1024], [4, 8, -512], [4, 7, -256], [5, 6, -128], [5, 5, -64], [4, 5, -32], [2, 7, 0], [3, 7, 128], [3, 8, 256], [4, 9, 512], [4, 10, 1024], [6, 32, -2049], [6, 32, 2048]] },
  // Table B.7
  { oob: false, lines: [[4, 9, -1024], [3, 8, -512], [4, 7, -256], [5, 6, -128], [5, 5, -64], [4, 5, -32], [4, 5, 0], [5, 5, 32], [5, 6, 64], [4, 7, 128], [3, 8, 256], [3, 9, 512], [3, 10, 1024], [5, 32, -1025], [5, 32, 2048]] },
  // Table B.8
  { oob: true, lines: [[8, 3, -15], [9, 1, -7], [8, 1, -5], [9, 0, -3], [7, 0, -2], [4, 0, -1], [2, 1, 0], [5, 0, 2], [6, 0, 3], [3, 4, 4], [6, 1, 20], [4, 4, 22], [4, 5, 38], [5, 6, 70], [5, 7, 134], [6, 7, 262], [7, 8, 390], [6, 10, 646], [9, 32, -16], [9, 32, 1670], [2, 0, 0]] },
  // Table B.9
  { oob: true, lines: [[8, 4, -31], [9, 2, -15], [8, 2, -11], [9, 1, -7], [7, 1, -5], [4, 1, -3], [3, 1, -1], [3, 1, 1], [5, 1, 3], [6, 1, 5], [3, 5, 7], [6, 2, 39], [4, 5, 43], [4, 6, 75], [5, 7, 139], [5, 8, 267], [6, 8, 523], [7, 9, 779], [6, 11, 1291], [9, 32, -32], [9, 32, 3339], [2, 0, 0]] },
  // Table B.10
  { oob: true, lines: [[7, 4, -21], [8, 0, -5], [7, 0, -4], [5, 0, -3], [2, 2, -2], [5, 0, 2], [6, 0, 3], [7, 0, 4], [8, 0, 5], [2, 6, 6], [5, 5, 70], [6, 5, 102], [6, 6, 134], [6, 7, 198], [6, 8, 326], [6, 9, 582], [6, 10, 1094], [7, 11, 2118], [8, 32, -22], [8, 32, 4166], [2, 0, 0]] },
  // Table B.11
  { oob: false, lines: [[1, 0, 1], [2, 1, 2], [4, 0, 4], [4, 1, 5], [5, 1, 7], [5, 2, 9], [6, 2, 13], [7, 2, 17], [7, 3, 21], [7, 4, 29], [7, 5, 45], [7, 6, 77], [0, 32, 0], [7, 32, 141]] },
  // Table B.12
  { oob: false, lines: [[1, 0, 1], [2, 0, 2], [3, 1, 3], [5, 0, 5], [5, 1, 6], [6, 1, 8], [7, 0, 10], [7, 1, 11], [7, 2, 13], [7, 3, 17], [7, 4, 25], [8, 5, 41], [0, 32, 0], [8, 32, 73]] },
  // Table B.13
  { oob: false, lines: [[1, 0, 1], [3, 0, 2], [4, 0, 3], [5, 0, 4], [4, 1, 5], [3, 3, 7], [6, 1, 15], [6, 2, 17], [6, 3, 21], [6, 4, 29], [6, 5, 45], [7, 6, 77], [0, 32, 0], [7, 32, 141]] },
  // Table B.14
  { oob: false, lines: [[3, 0, -2], [3, 0, -1], [1, 0, 0], [3, 0, 1], [3, 0, 2], [0, 32, -3], [0, 32, 3]] },
  // Table B.15
  { oob: false, lines: [[7, 4, -24], [6, 2, -8], [5, 1, -4], [4, 0, -2], [3, 0, -1], [1, 0, 0], [3, 0, 1], [4, 0, 2], [5, 1, 3], [6, 2, 5], [7, 4, 9], [7, 32, -25], [7, 32, 25]] },
];

/** MSB-first bits of a segment's data, from a byte position to the segment's end. Reading past the end is a DataError. */
export class BitReader {
  private pos: number;

  constructor(
    private readonly d: Uint8Array,
    startByte: number,
    private readonly end: number,
  ) {
    this.pos = startByte * 8;
  }

  /** One bit at a time, as many as `n` (up to 32), read as an unsigned number. */
  bits(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.pos >> 3;
      if (byte >= this.end) throw new DataError("a Huffman-coded segment ends in the middle of a code");
      v = v * 2 + ((this.d[byte] >> (7 - (this.pos & 7))) & 1);
      this.pos++;
    }
    return v;
  }

  /** A signed 32-bit number, big-endian (the form the table segment gives its lower and upper bounds in). */
  int32(): number {
    const v = this.bits(32);
    return v >= 0x80000000 ? v - 0x100000000 : v;
  }

  /** Skips the bits left in the current byte (7.2.7 and the Huffman segments' byte alignment). */
  align(): void {
    this.pos = Math.ceil(this.pos / 8) * 8;
  }

  /** The byte the next bit is in. */
  bytePos(): number {
    return this.pos >> 3;
  }

  /** Moves to a byte position. */
  seekByte(byte: number): void {
    this.pos = byte * 8;
  }
}

/**
 * A code table ready to decode: the codes are assigned from the prefix lengths in the standard's order (B.3), and
 * a value is read as its code followed by its range's offset bits (B.4).
 */
export class HuffTable {
  readonly lines: Line[];
  private readonly byCode = new Map<string, Line>();

  constructor(lines: Line[]) {
    this.lines = lines.filter((l) => l.prefLen > 0);
    const lenCount: number[] = [];
    let maxLen = 0;
    for (const l of this.lines) {
      lenCount[l.prefLen] = (lenCount[l.prefLen] ?? 0) + 1;
      maxLen = Math.max(maxLen, l.prefLen);
      if (l.prefLen > 255) throw new DataError("a Huffman code is longer than 255 bits");
    }
    // B.3: the first code of each length follows from the codes of the shorter lengths
    const next: number[] = [];
    let first = 0;
    for (let len = 1; len <= maxLen; len++) {
      first = (first + (lenCount[len - 1] ?? 0)) << 1;
      next[len] = first;
    }
    for (const l of this.lines) {
      const code = next[l.prefLen]++;
      const key = `${l.prefLen}:${code}`;
      if (this.byCode.has(key)) throw new DataError("a Huffman table has two codes alike");
      this.byCode.set(key, l);
    }
  }

  /** The next value: null for the out-of-band value. */
  decode(r: BitReader): number | null {
    let code = 0;
    for (let len = 1; len <= 255; len++) {
      code = code * 2 + r.bits(1);
      const line = this.byCode.get(`${len}:${code}`);
      if (!line) continue;
      if (line.kind === "oob") return null;
      const offset = line.rangeLen === 0 ? 0 : r.bits(line.rangeLen);
      return line.kind === "lower" ? line.rangeLow - offset : line.rangeLow + offset;
    }
    throw new DataError("a Huffman code matches no line of its table");
  }
}

/** A standard table (1 to 15) as a HuffTable. Its out-of-band line, when it has one, is the last line. */
export function standardTable(n: number): HuffTable {
  const t = STANDARD_TABLES[n];
  if (!t || t.lines.length === 0) throw new DataError(`there is no standard Huffman table ${n}`);
  return new HuffTable(linesOf(t.lines, t.oob));
}

/** The lines of a table from its (PREFLEN, RANGELEN, RANGELOW) list, with each line's kind as the standard reads it. */
function linesOf(rows: readonly (readonly [number, number, number])[], oob: boolean): Line[] {
  return rows.map(([prefLen, rangeLen, rangeLow], i) => {
    let kind: LineKind = "value";
    if (oob && i === rows.length - 1) kind = "oob";
    else if (rangeLen === 32 && rangeLow < 0) kind = "lower";
    else if (rangeLen === 32) kind = "upper";
    return { prefLen, rangeLen, rangeLow, kind };
  });
}

/**
 * A code table of a table segment (type 53, B.2): the flags, the range of values it covers, and one line per
 * range, then the lower and upper range lines and the out-of-band line when the flags ask for it.
 */
export function parseCustomTable(d: Uint8Array, start: number, end: number): HuffTable {
  const r = new BitReader(d, start, end);
  const flags = r.bits(8);
  const oob = (flags & 1) === 1;
  const psBits = ((flags >> 1) & 7) + 1;
  const rsBits = ((flags >> 4) & 7) + 1;
  const low = r.int32();
  const high = r.int32();
  if (low > high) throw new DataError("a Huffman table's range is backwards");
  const lines: Line[] = [];
  let cur = low;
  while (cur < high) {
    const prefLen = r.bits(psBits);
    const rangeLen = r.bits(rsBits);
    lines.push({ prefLen, rangeLen, rangeLow: cur, kind: "value" });
    cur += 2 ** rangeLen;
    if (lines.length > 100_000) throw new DataError("a Huffman table has too many lines");
  }
  lines.push({ prefLen: r.bits(psBits), rangeLen: 32, rangeLow: low - 1, kind: "lower" });
  lines.push({ prefLen: r.bits(psBits), rangeLen: 32, rangeLow: high, kind: "upper" });
  if (oob) lines.push({ prefLen: r.bits(psBits), rangeLen: 0, rangeLow: 0, kind: "oob" });
  return new HuffTable(lines);
}

/** A table of (PREFLEN, RANGELEN 0, value) lines: each value is its own code, as the symbol ID and run-code tables are. */
export function valueTable(prefLens: readonly number[]): HuffTable {
  return new HuffTable(prefLens.map((prefLen, i) => ({ prefLen, rangeLen: 0, rangeLow: i, kind: "value" as const })));
}

// CCITT fax decoding for the PDF filter CCITTFaxDecode (ISO 32000-1 section 7.4.6, Table 11). The filter
// reads ITU-T T.4 fax codes (Group 3: one-dimensional when K is 0, mixed one- and two-dimensional with a
// tag bit per line when K is above 0) or T.6 codes (Group 4, pure two-dimensional when K is below 0) and
// gives packed 1-bit rows, each padded to a whole byte, most significant bit first. The run-length code
// tables (the white and black terminating and make-up codes, and the extended make-up codes 1792 to 2560
// that both colours share) and the two-dimensional mode codes follow T.4 section 4 and T.6 section 2. The
// line rules (the reference line's changing elements b1 and b2, the coding line's a0, a1 and a2, and the
// pass, horizontal and vertical modes) follow T.4 section 4.2 and T.6 section 2.2. The reader that was
// compared for the rules is pdf.js's src/core/ccitt.js (Apache-2.0); this file is written here.
//
// Bad or cut-short data keeps the rows decoded before the damage. The row that was being decoded is
// dropped, and the rows still to come are padded white to Rows. Only data that decodes to no row at all
// is an error. Rows and Columns come from the parms; for a picture the stream's Height and Width stand in
// when the parms leave them out (faxParms).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The decoding parameters of a CCITTFaxDecode filter, with Table 11's defaults filled in. */
export interface FaxParms {
  /** below 0: pure two-dimensional (Group 4); 0: one-dimensional (Group 3); above 0: mixed, with a tag bit per line */
  K: number;
  /** the width of a row in pixels */
  Columns: number;
  /** the number of rows, or 0 when it is not known (the rows decoded are then the picture) */
  Rows: number;
  EncodedByteAlign: boolean;
  EndOfLine: boolean;
  /** whether the data is expected to end with an end-of-block (the decoder stops there either way) */
  EndOfBlock: boolean;
  /** true when a 1 bit is a black pixel; by default a 0 bit is black, as in a DeviceGray picture */
  BlackIs1: boolean;
  /** how many damaged rows the file's writer expects before an error; the decoder keeps what it can read regardless */
  DamagedRowsBeforeError: number;
}

/** The decoded rows, and how the decoding ended. */
export interface FaxDecoded {
  /** the packed rows: `rows` of them, each `Math.ceil(Columns / 8)` bytes */
  bits: Uint8Array;
  /** the number of rows in `bits` */
  rows: number;
  /** the rows that decoded from the data, before any padding */
  decoded: number;
  /** the row where the data went bad or ran short, or null when it ended cleanly */
  stoppedAt: number | null;
}

/** The parameters as the file names them (any may be left out, and each is read as it is written). */
export interface FaxOptions {
  K?: unknown;
  Columns?: unknown;
  Rows?: unknown;
  EncodedByteAlign?: unknown;
  EndOfLine?: unknown;
  EndOfBlock?: unknown;
  BlackIs1?: unknown;
  DamagedRowsBeforeError?: unknown;
}

/** The largest picture, in pixels, a fax stream may fill (the picture reader's own limit). */
const MAX_FAX_PIXELS = 268_435_456;

/** White terminating codes for the run lengths 0 to 63 (T.4 Table 2). */
const WHITE_TERMINATING = [
  "00110101", "000111", "0111", "1000", "1011", "1100", "1110", "1111", "10011", "10100", "00111", "01000", "001000", "000011", "110100", "110101",
  "101010", "101011", "0100111", "0001100", "0001000", "0010111", "0000011", "0000100", "0101000", "0101011", "0010011", "0100100", "0011000", "00000010", "00000011", "00011010",
  "00011011", "00010010", "00010011", "00010100", "00010101", "00010110", "00010111", "00101000", "00101001", "00101010", "00101011", "00101100", "00101101", "00000100", "00000101", "00001010",
  "00001011", "01010010", "01010011", "01010100", "01010101", "00100100", "00100101", "01011000", "01011001", "01011010", "01011011", "01001010", "01001011", "00110010", "00110011", "00110100",
];

/** White make-up codes for the run lengths 64, 128 … 1728 (T.4 Table 3a). */
const WHITE_MAKEUP = [
  "11011", "10010", "010111", "0110111", "00110110", "00110111", "01100100", "01100101", "01101000", "01100111", "011001100", "011001101", "011010010", "011010011",
  "011010100", "011010101", "011010110", "011010111", "011011000", "011011001", "011011010", "011011011", "010011000", "010011001", "010011010", "011000", "010011011",
];

/** Black terminating codes for the run lengths 0 to 63 (T.4 Table 2). */
const BLACK_TERMINATING = [
  "0000110111", "010", "11", "10", "011", "0011", "0010", "00011", "000101", "000100", "0000100", "0000101", "0000111", "00000100", "00000111", "000011000",
  "0000010111", "0000011000", "0000001000", "00001100111", "00001101000", "00001101100", "00000110111", "00000101000", "00000010111", "00000011000", "000011001010", "000011001011", "000011001100", "000011001101", "000001101000", "000001101001",
  "000001101010", "000001101011", "000011010010", "000011010011", "000011010100", "000011010101", "000011010110", "000011010111", "000001101100", "000001101101", "000011011010", "000011011011", "000001010100", "000001010101", "000001010110", "000001010111",
  "000001100100", "000001100101", "000001010010", "000001010011", "000000100100", "000000110111", "000000111000", "000000100111", "000000101000", "000001011000", "000001011001", "000000101011", "000000101100", "000001011010", "000001100110", "000001100111",
];

/** Black make-up codes for the run lengths 64, 128 … 1728 (T.4 Table 3b). */
const BLACK_MAKEUP = [
  "0000001111", "000011001000", "000011001001", "000001011011", "000000110011", "000000110100", "000000110101", "0000001101100", "0000001101101", "0000001001010", "0000001001011", "0000001001100", "0000001001101", "0000001110010",
  "0000001110011", "0000001110100", "0000001110101", "0000001110110", "0000001110111", "0000001010010", "0000001010011", "0000001010100", "0000001010101", "0000001011010", "0000001011011", "0000001100100", "0000001100101",
];

/** Extended make-up codes for the run lengths 1792 … 2560, shared by both colours (T.4 Table 3c). */
const EXTENDED_MAKEUP = [
  "00000001000", "00000001100", "00000001101", "000000010010", "000000010011", "000000010100", "000000010101", "000000010110", "000000010111", "000000011100", "000000011101", "000000011110", "000000011111",
];

/** A code table: for each code length, the codes of that length and the run each one stands for. */
type Table<T> = Map<number, T>[];

function codeTable(entries: readonly [string, number][]): Table<number> {
  const t: Table<number> = Array.from({ length: 14 }, () => new Map<number, number>());
  for (const [bits, run] of entries) t[bits.length].set(parseInt(bits, 2), run);
  return t;
}

/** The codes of a colour's runs: terminating codes 0 to 63, make-up codes 64 to 2560. */
function runCodes(terminating: readonly string[], makeup: readonly string[]): Table<number> {
  const entries: [string, number][] = terminating.map((bits, run): [string, number] => [bits, run]);
  makeup.forEach((bits, i) => entries.push([bits, 64 * (i + 1)]));
  EXTENDED_MAKEUP.forEach((bits, i) => entries.push([bits, 1792 + 64 * i]));
  return codeTable(entries);
}

const WHITE_RUNS = runCodes(WHITE_TERMINATING, WHITE_MAKEUP);
const BLACK_RUNS = runCodes(BLACK_TERMINATING, BLACK_MAKEUP);

/** The two-dimensional mode codes (T.4 Table 4, T.6 Table 1). */
type Mode = "pass" | "horizontal" | "V0" | "VR1" | "VR2" | "VR3" | "VL1" | "VL2" | "VL3";
const MODES = codeTable([
  ["1", 0],
  ["011", 1],
  ["010", 2],
  ["001", 3],
  ["0001", 4],
  ["000011", 5],
  ["000010", 6],
  ["0000011", 7],
  ["0000010", 8],
]);
const MODE_NAMES: Mode[] = ["V0", "VR1", "VL1", "horizontal", "pass", "VR2", "VL2", "VR3", "VL3"];
/** The a1 offset of each vertical mode, by its name. */
const VERTICAL_OFFSET: Partial<Record<Mode, number>> = { V0: 0, VR1: 1, VR2: 2, VR3: 3, VL1: -1, VL2: -2, VL3: -3 };

/** A decoding error that ends the data at this point (the row being read is dropped). */
class FaxError extends Error {}

/** The bits of the data, most significant first. */
class BitReader {
  pos = 0;
  readonly bits: number;

  constructor(private readonly data: Uint8Array) {
    this.bits = data.length * 8;
  }

  get left(): number {
    return this.bits - this.pos;
  }

  bitAt(at: number): number {
    return (this.data[at >> 3] >> (7 - (at & 7))) & 1;
  }

  bit(): number {
    if (this.pos >= this.bits) throw new FaxError("the data ends");
    return this.bitAt(this.pos++);
  }

  align(): void {
    this.pos = Math.min(this.bits, (this.pos + 7) & ~7);
  }
}

/** Reads one code of a table, bit by bit, and gives the value it stands for. */
function readCode<T>(br: BitReader, t: Table<T>): T {
  let code = 0;
  for (let len = 1; len < t.length; len++) {
    code = (code << 1) | br.bit();
    const v = t[len].get(code);
    if (v !== undefined) return v;
  }
  throw new FaxError("no code matches");
}

/** One run of a colour: its make-up codes add up, and a terminating code ends it. */
function readRun(br: BitReader, black: boolean): number {
  const t = black ? BLACK_RUNS : WHITE_RUNS;
  let run = 0;
  for (;;) {
    const v = readCode(br, t);
    run += v;
    if (v < 64) return run;
  }
}

/** The number of zero bits from `at` before a 1, or −1 when the data ends first. */
function zerosAhead(br: BitReader, at: number): number {
  let p = at;
  while (p < br.bits && br.bitAt(p) === 0) p++;
  return p < br.bits ? p - at : -1;
}

/** Whether an end-of-line pattern (eleven 0 bits and a 1, with any fill zeros before it) comes next. */
function eolAhead(br: BitReader): boolean {
  const z = zerosAhead(br, br.pos);
  return z >= 11;
}

/** Consumes the next end-of-line pattern with any fill zeros before it; false when none comes next. */
function skipEol(br: BitReader): boolean {
  const z = zerosAhead(br, br.pos);
  if (z < 11) return false;
  br.pos += z + 1;
  return true;
}

/**
 * Records a change of colour at `at` on a coding line. Two changes at one place cancel (a zero-length run),
 * which keeps the changes alternating in colour.
 */
function pushChange(changes: number[], at: number, columns: number): void {
  if (at > columns) at = columns;
  if (changes.length > 0 && changes[changes.length - 1] === at) changes.pop();
  else changes.push(at);
}

/** One line coded one-dimensionally (T.4 section 4.1): runs of white and black, starting with white. */
function line1D(br: BitReader, columns: number): number[] {
  const changes: number[] = [];
  let pos = 0;
  let black = false;
  while (pos < columns) {
    pos += readRun(br, black);
    if (pos > columns) pos = columns;
    pushChange(changes, pos, columns);
    black = !black;
  }
  return changes;
}

/**
 * One line coded two-dimensionally (T.4 section 4.2, T.6 section 2.2) against the reference line's changes.
 * a0 is the last position fixed on this line (−1 before the first pixel), `black` its colour. b1 is the first
 * change on the reference line after a0 whose colour is the opposite of a0's, and b2 the change after it.
 */
function line2D(br: BitReader, columns: number, ref: readonly number[]): number[] {
  const changes: number[] = [];
  let a0 = -1;
  let black = false;
  let cursor = 0;
  while (a0 < columns) {
    while (cursor < ref.length && ref[cursor] <= a0) cursor++;
    // a change to black sits at an even index of the reference line, a change to white at an odd one
    let i = cursor;
    while (i < ref.length && (i & 1) !== (black ? 1 : 0)) i++;
    const b1 = i < ref.length ? ref[i] : columns;
    const b2 = i + 1 < ref.length ? ref[i + 1] : columns;
    const mode = MODE_NAMES[readCode(br, MODES)];
    if (mode === "pass") {
      a0 = b2;
    } else if (mode === "horizontal") {
      const start = Math.max(a0, 0);
      const r1 = readRun(br, black);
      const r2 = readRun(br, !black);
      const a1 = Math.min(columns, start + r1);
      const a2 = Math.min(columns, a1 + r2);
      pushChange(changes, a1, columns);
      pushChange(changes, a2, columns);
      a0 = a2;
    } else {
      const a1 = b1 + (VERTICAL_OFFSET[mode] ?? 0);
      if (a1 < Math.max(a0, 0) || a1 > columns) throw new FaxError("a vertical change is out of place");
      pushChange(changes, a1, columns);
      black = !black;
      a0 = a1;
    }
  }
  return changes;
}

/**
 * Packs one line's changes into the bytes from `at`. A black pixel is the bit `blackBit` (0 unless BlackIs1),
 * so a white pixel is the other bit; the bits past the last column keep the white value.
 */
function packLine(changes: readonly number[], columns: number, blackBit: number, out: Uint8Array, at: number): void {
  const whiteBit = 1 - blackBit;
  out.fill(whiteBit ? 0xff : 0, at, at + Math.ceil(columns / 8));
  for (let k = 0; k < changes.length; k += 2) {
    const from = changes[k];
    const to = k + 1 < changes.length ? changes[k + 1] : columns;
    for (let x = from; x < Math.min(to, columns); x++) {
      const byte = at + (x >> 3);
      const mask = 0x80 >> (x & 7);
      if (blackBit) out[byte] |= mask;
      else out[byte] &= ~mask;
    }
  }
}

/** The rows of the data, with how the decoding ended (see FaxDecoded). */
export function ccittFaxDetailTs(data: Uint8Array, parms: FaxParms): FaxDecoded {
  const columns = Math.floor(parms.Columns);
  if (!(columns >= 1)) throw new Error("the fax picture has no columns");
  const rowBytes = Math.ceil(columns / 8);
  const limit = parms.Rows > 0 ? Math.floor(parms.Rows) : Infinity;
  if (limit !== Infinity && limit * columns > MAX_FAX_PIXELS) throw new Error("the fax picture is too large");
  const blackBit = parms.BlackIs1 ? 1 : 0;
  const br = new BitReader(data);
  const lines: number[][] = [];
  let ref: number[] = [];
  let stoppedAt: number | null = null;
  while (lines.length < limit && br.left > 0) {
    const start = br.pos;
    try {
      if (parms.K < 0 && parms.EncodedByteAlign) br.align();
      let eols = 0;
      while (skipEol(br)) eols++;
      // two end-of-lines in a row are the end of the data (EOFB for Group 4, RTC for Group 3)
      if (eols >= 2) break;
      if (parms.EncodedByteAlign && parms.K >= 0 && eols === 0) br.align();
      let twoD = parms.K < 0;
      if (parms.K > 0) {
        if (br.left <= 0) break;
        twoD = br.bit() === 0;
        // a tag bit followed by another end-of-line is the end of a mixed stream's data
        if (eolAhead(br)) break;
      }
      const changes = twoD ? line2D(br, columns, ref) : line1D(br, columns);
      lines.push(changes);
      ref = changes;
    } catch (err) {
      if (!(err instanceof FaxError)) throw err;
      // a tail of zero bits is padding, not damage
      if (zerosAhead(br, start) === -1) break;
      stoppedAt = lines.length;
      break;
    }
  }
  const decoded = lines.length;
  if (decoded === 0) throw new Error("the fax data decodes to no row");
  const rows = limit === Infinity ? decoded : limit;
  const bits = new Uint8Array(rows * rowBytes);
  lines.forEach((changes, y) => packLine(changes, columns, blackBit, bits, y * rowBytes));
  // rows the data did not reach are white
  for (let y = decoded; y < rows; y++) bits.fill(blackBit ? 0 : 0xff, y * rowBytes, (y + 1) * rowBytes);
  return { bits, rows, decoded, stoppedAt };
}

/** The packed 1-bit rows of a CCITT fax stream, as the PDF filter gives them (see FaxDecoded for the damage rules). */
export function ccittFaxTs(data: Uint8Array, parms: FaxParms): Uint8Array {
  return ccittFaxDetailTs(data, parms).bits;
}

/**
 * The filter's parameters from a DecodeParms dictionary's values, with Table 11's defaults. For a picture,
 * `picture` gives the stream's Width and Height: Columns defaults to the Width (the picture's rows must be
 * its width, where the table's 1728 would not be) and Rows to the Height.
 */
export function faxParmsTs(o: FaxOptions | null, picture: { width: number; height: number } | null): FaxParms {
  const int = (v: unknown, dflt: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : dflt);
  const flag = (v: unknown, dflt: boolean): boolean => (typeof v === "boolean" ? v : dflt);
  return {
    K: int(o?.K, 0),
    Columns: int(o?.Columns, picture && picture.width >= 1 ? Math.trunc(picture.width) : 1728),
    Rows: int(o?.Rows, picture && picture.height >= 1 ? Math.trunc(picture.height) : 0),
    EncodedByteAlign: flag(o?.EncodedByteAlign, false),
    EndOfLine: flag(o?.EndOfLine, false),
    EndOfBlock: flag(o?.EndOfBlock, true),
    BlackIs1: flag(o?.BlackIs1, false),
    DamagedRowsBeforeError: int(o?.DamagedRowsBeforeError, 0),
  };
}

/** The rows of a CCITT fax stream with how the decoding ended (ccittFaxDetailTs): read in pdf.wasm once a program hands it the module. */
export function ccittFaxDetail(data: Uint8Array, parms: FaxParms): FaxDecoded {
  const d = wasm.call(0, [data, parms]);
  return d === NO_WASM ? ccittFaxDetailTs(data, parms) : (d as FaxDecoded);
}

/** The packed 1-bit rows of a CCITT fax stream (ccittFaxTs): read in pdf.wasm once a program hands it the module. */
export function ccittFax(data: Uint8Array, parms: FaxParms): Uint8Array {
  const bits = wasm.call(1, [data, parms]);
  return bits === NO_WASM ? ccittFaxTs(data, parms) : (bits as Uint8Array);
}

/** The filter's parameters from a DecodeParms dictionary (faxParmsTs): read in pdf.wasm once a program hands it the module. */
export function faxParms(o: FaxOptions | null, picture: { width: number; height: number } | null): FaxParms {
  const parms = wasm.call(2, [o, picture]);
  return parms === NO_WASM ? faxParmsTs(o, picture) : (parms as FaxParms);
}

/** Every code of a colour as a bit string: the terminating, the make-up and the extended make-up codes; for the checks. */
export function faxCodeStrings(black: boolean): string[] {
  return [...(black ? BLACK_TERMINATING : WHITE_TERMINATING), ...(black ? BLACK_MAKEUP : WHITE_MAKEUP), ...EXTENDED_MAKEUP];
}

/** The code for one run of a colour, as its bit string (a make-up code then a terminating one for a long run); for the checks. */
/**
 * The code words of one run (pdf.wasm's operation 253 gives each word as a table and an index; the words are read here from
 * the tables), or faxRunCodesTs's where no module is in use.
 */
export function faxRunCodes(run: number, black: boolean): string[] {
  const term = black ? BLACK_TERMINATING : WHITE_TERMINATING;
  const makeup = black ? BLACK_MAKEUP : WHITE_MAKEUP;
  const got = wasm.call(253, [run, black ? 1 : 0, term.length, makeup.length, EXTENDED_MAKEUP.length]);
  if (got === NO_WASM) return faxRunCodesTs(run, black);
  const pairs = Array.from(got as ArrayLike<number>);
  const out: string[] = [];
  for (let k = 0; k < pairs.length; k += 2) {
    const i = pairs[k + 1]!;
    out.push(pairs[k] === 0 ? EXTENDED_MAKEUP[i]! : pairs[k] === 1 ? makeup[i]! : term[i]!);
  }
  return out;
}

/** faxRunCodes in TypeScript (the module's operation 253 is the same steps, rust/src/small.rs). */
export function faxRunCodesTs(run: number, black: boolean): string[] {
  const term = black ? BLACK_TERMINATING : WHITE_TERMINATING;
  const makeup = black ? BLACK_MAKEUP : WHITE_MAKEUP;
  const out: string[] = [];
  let left = run;
  while (left >= 2560) {
    out.push(EXTENDED_MAKEUP[EXTENDED_MAKEUP.length - 1]);
    left -= 2560;
  }
  if (left >= 1792) {
    const i = Math.floor((left - 1792) / 64);
    out.push(EXTENDED_MAKEUP[i]);
    left -= 1792 + 64 * i;
  }
  if (left >= 64) {
    const i = Math.floor(left / 64) - 1;
    out.push(makeup[i]);
    left -= 64 * (i + 1);
  }
  out.push(term[left]);
  return out;
}

/** The lengths of the tables faxRunCodes reads (terminating, makeup, extended makeup), for the module's call (operation 253). */
export function faxTableLengths(black: boolean): number[] {
  return [(black ? BLACK_TERMINATING : WHITE_TERMINATING).length, (black ? BLACK_MAKEUP : WHITE_MAKEUP).length, EXTENDED_MAKEUP.length];
}

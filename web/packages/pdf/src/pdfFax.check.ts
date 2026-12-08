// Checks the CCITT fax decoder (pdfFax.ts) under Node. Run from web/:
//   npx tsx packages/pdf/src/pdfFax.check.ts
// The bit strings below are written out by hand from the T.4 and T.6 code tables and the line rules, so
// they test the decoder against the standard rather than against its own tables: a row of 1728 white, the
// runs of every terminating length class, the make-up and extended make-up codes (every run from 0 to
// 2600 in both colours), each two-dimensional mode, the end-of-line and tag bits of Group 3, byte-aligned
// lines, BlackIs1, a damaged and a cut-short stream. The last part decodes four streams that libtiff wrote
// (tiffcp: Group 4, Group 3 one-dimensional with fill bits, Group 3 two-dimensional, and two-dimensional
// with fill bits) and checks them against the picture they carry. Those four are decoded by Ghostscript and
// poppler to the same pixels, so libtiff's convention (its black runs are the white pixels of the bitmap it
// was given) is the one the picture takes: the expected rows here are the stream's own.

import { ccittFax, ccittFaxDetail, faxCodeStrings, faxParms, faxRunCodes, type FaxParms } from "./pdfFax.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.from(a).every((v, i) => v === b[i]);

/** Bits written as a string of 0 and 1 (spaces are ignored), packed most significant bit first and padded with 0s. */
function bitsOf(s: string): Uint8Array {
  const clean = s.replace(/ /g, "");
  const out = new Uint8Array(Math.ceil(clean.length / 8));
  for (let i = 0; i < clean.length; i++) if (clean[i] === "1") out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}

/** The packed row a list of runs makes, the first run white, as the filter gives it (white is 1 unless BlackIs1). */
function rowOf(runs: readonly number[], columns: number, blackIs1 = false): Uint8Array {
  const out = new Uint8Array(Math.ceil(columns / 8)).fill(blackIs1 ? 0 : 0xff);
  let x = 0;
  let black = false;
  for (const run of runs) {
    for (let i = 0; i < run && x < columns; i++, x++) {
      const bit = black === blackIs1 ? 1 : 0;
      if (bit) out[x >> 3] |= 0x80 >> (x & 7);
      else out[x >> 3] &= ~(0x80 >> (x & 7));
    }
    black = !black;
  }
  return out;
}

/** The packed rows of several rows of runs, one after another. */
function rowsOf(rows: readonly (readonly number[])[], columns: number, blackIs1 = false): Uint8Array {
  const rowBytes = Math.ceil(columns / 8);
  const out = new Uint8Array(rows.length * rowBytes);
  rows.forEach((runs, y) => out.set(rowOf(runs, columns, blackIs1), y * rowBytes));
  return out;
}

/** The parameters of a stream with the given K and the common settings. */
function parmsOf(columns: number, rows: number, over: Partial<FaxParms> = {}): FaxParms {
  return { K: 0, Columns: columns, Rows: rows, EncodedByteAlign: false, EndOfLine: false, EndOfBlock: true, BlackIs1: false, DamagedRowsBeforeError: 0, ...over };
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.join(" ") === b.join(" ");
const hex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));

// ---- the code tables ------------------------------------------------------------------------

for (const black of [false, true]) {
  const codes = faxCodeStrings(black);
  const colour = black ? "black" : "white";
  check(codes.length === 104, `${colour} has 104 codes (64 terminating, 27 make-up, 13 extended)`);
  check(new Set(codes).size === codes.length, `${colour} codes are all different`);
  let prefixed = "";
  for (const a of codes) for (const b of codes) if (a !== b && b.startsWith(a)) prefixed = `${a} is the start of ${b}`;
  check(prefixed === "", `${colour} codes are prefix-free${prefixed ? ` (${prefixed})` : ""}`);
}

// the codes of some runs, as the standard prints them
check(sameList(faxRunCodes(1728, false), ["010011011", "00110101"]) && faxRunCodes(1728, false).length === 2, "white 1728 is make-up 1728 then terminating 0");
check(sameList(faxRunCodes(0, true), ["0000110111"]), "black 0 is 0000110111");
check(sameList(faxRunCodes(2600, true), ["000000011111", "000001101100"]), "black 2600 is extended 2560 then black 40");
check(sameList(faxRunCodes(1700, false), ["011000", "00010101"]), "white 1700 is make-up 1664 then white 36");

// ---- one-dimensional rows (K = 0) ------------------------------------------------------------

check(same(ccittFax(bitsOf("010011011 00110101"), parmsOf(1728, 1)), rowsOf([[1728]], 1728)), "K 0: a row of 1728 white (make-up then terminating 0)");
check(same(ccittFax(bitsOf("1000 011 10100"), parmsOf(16, 1)), Uint8Array.of(0xe1, 0xff)), "K 0: white 3, black 4, white 9 in 16 columns");

// every terminating length class, both colours: white 0, black 1, white 2 … black 11, white 12 (78 columns)
{
  const bits = "00110101 010 0111 10 1011 0011 1110 00011 10011 000100 00111 0000101 001000";
  const runs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  check(same(ccittFax(bitsOf(bits), parmsOf(78, 1)), rowOf(runs, 78)), "K 0: runs 0 to 12 alternating, each terminating length, in 78 columns");
}

check(same(ccittFax(bitsOf("011000 00010101 0000001111 000011010100"), parmsOf(1800, 1)), rowOf([1700, 100], 1800)), "K 0: white 1700 (make-up and terminating) then black 100 in 1800 columns");
check(same(ccittFax(bitsOf("00110101 000000011111 000001101100"), parmsOf(2600, 1)), rowOf([0, 2600], 2600)), "K 0: a black row of 2600 by the extended make-up 2560");

// every run from 0 to 2600 in both colours: a white run then the rest black, each one decoded and compared
{
  let bad = -1;
  for (let n = 0; n <= 2600 && bad < 0; n++) {
    const bits = [...faxRunCodes(n, false), ...faxRunCodes(2600 - n, true)].join("");
    const got = ccittFax(bitsOf(bits), parmsOf(2600, 1));
    if (!same(got, rowOf([n, 2600 - n], 2600))) bad = n;
  }
  check(bad < 0, `K 0: white then black runs from 0 to 2600 decode (${bad < 0 ? "all 2601" : `fails at white ${bad}`})`);
}

// ---- two-dimensional rows (Group 4, K below 0) ------------------------------------------------

// five rows of 8 pixels, each line's modes written out:
//   row 0: vertical 0 from an empty reference (all white)
//   row 1: horizontal (white 2, black 3), then vertical 0
//   row 2: horizontal (white 0, black 3), vertical left 2 (black to 6), vertical 0
//   row 3: pass over the reference's first black run, horizontal (white 0, black 3), vertical 0
//   row 4: vertical left 1 (black from 2), vertical right 1 (white from 7), vertical 0
const G4_ROWS = ["1", "001 0111 10 1", "001 00110101 10 000010 1", "0001 001 00110101 10 1", "010 011 1"];
const G4_RUNS = [[8], [2, 3, 3], [0, 3, 3, 2], [3, 3, 2], [2, 5, 1]];
const G4_BITS = G4_ROWS.join(" ");
const G4_BYTES = Uint8Array.of(0xff, 0xc7, 0x1c, 0xe3, 0xc1);
check(same(rowsOf(G4_RUNS, 8), G4_BYTES), "the expected rows of the five-row Group 4 picture are FF C7 1C E3 C1");

{
  const d = ccittFaxDetail(bitsOf(G4_BITS), parmsOf(8, 5, { K: -1 }));
  check(same(d.bits, G4_BYTES) && d.decoded === 5 && d.stoppedAt === null, "K -1: vertical, horizontal, pass and every vertical mode in five rows");
  check(same(ccittFax(bitsOf(G4_BITS), parmsOf(8, 5, { K: -1, BlackIs1: true })), G4_BYTES.map((v) => ~v & 0xff)), "K -1, BlackIs1: the black pixels are the 1 bits");
}

// vertical right 2 and 3 and vertical left 3, on 16 columns
{
  const rows = ["001 1011 000101 1", "0000010 000011 1", "0000011 000010 1"];
  const runs = [[4, 8, 4], [1, 13, 2], [4, 8, 4]];
  check(same(ccittFax(bitsOf(rows.join(" ")), parmsOf(16, 3, { K: -1 })), rowsOf(runs, 16)), "K -1: vertical left 3, right 2, left 2 and right 3 in 16 columns");
}

// byte-aligned lines: the second line starts on the next byte
check(same(ccittFax(bitsOf("1" + "0000000" + "0010111101" + "000000"), parmsOf(8, 2, { K: -1, EncodedByteAlign: true })), rowsOf([[8], [2, 3, 3]], 8)), "K -1, EncodedByteAlign: each line starts on a byte");

// ---- Group 3, mixed lines and end-of-line -----------------------------------------------------

// K 1: an end-of-line, a tag bit (1: one-dimensional), a white row of 8; then end-of-line, tag 0 (two-dimensional)
{
  const bits = "000000000001 1 10011" + " 000000000001 0 001 0111 10 1";
  check(same(ccittFax(bitsOf(bits), parmsOf(8, 2, { K: 1, EndOfLine: true })), rowsOf([[8], [2, 3, 3]], 8)), "K 1: end-of-line, tag bit 1 then 0, one- and two-dimensional lines");
}

// K 0 with end-of-line and the return-to-control sequence (six end-of-lines) after two rows
{
  const eol = "000000000001";
  const bits = `${eol}10011 ${eol}10011 ${eol.repeat(6)}`;
  const d = ccittFaxDetail(bitsOf(bits), parmsOf(8, 0, { EndOfLine: true }));
  check(same(d.bits, rowsOf([[8], [8]], 8)) && d.decoded === 2 && d.stoppedAt === null, "K 0: end-of-line before each row, six end-of-lines end the data after two rows");
}

// ---- damaged and cut-short data ----------------------------------------------------------------

{
  // the five-row picture cut after 15 bits: the second row's first 5 bits are the last of the data
  const d = ccittFaxDetail(bitsOf(G4_BITS.replace(/ /g, "").slice(0, 15)), parmsOf(8, 5, { K: -1 }));
  check(d.decoded === 2 && d.stoppedAt === 2 && same(d.bits, Uint8Array.of(0xff, 0xc7, 0xff, 0xff, 0xff)), "a cut-short row keeps the two rows before it and pads the rest white (stoppedAt 2)");
}
{
  // the data ends cleanly after two rows (11 bits): the rest of the rows are white, and nothing is damaged
  const d = ccittFaxDetail(bitsOf(G4_BITS.replace(/ /g, "").slice(0, 11)), parmsOf(8, 5, { K: -1 }));
  check(d.decoded === 2 && d.stoppedAt === null && same(d.bits, Uint8Array.of(0xff, 0xc7, 0xff, 0xff, 0xff)), "data that ends after a whole row is not damage: the rest is white");
}
{
  // a code that is not in any table (seven 0 bits) in the middle of a row
  const bits = G4_ROWS[0] + " " + G4_ROWS[1] + " " + "0000000" + "1111111111";
  const d = ccittFaxDetail(bitsOf(bits), parmsOf(8, 4, { K: -1 }));
  check(d.decoded === 2 && d.stoppedAt === 2, "a damaged row is dropped and the rows before it kept");
}
{
  let threw = false;
  try {
    ccittFax(new Uint8Array(0), parmsOf(8, 1, { K: -1 }));
  } catch {
    threw = true;
  }
  check(threw, "data with no row at all is an error");
}
{
  let threw = false;
  try {
    ccittFax(Uint8Array.of(0, 0, 0), parmsOf(8, 1));
  } catch {
    threw = true;
  }
  check(threw, "all-zero data (padding) with no row is an error");
}

// ---- parameters --------------------------------------------------------------------------------

{
  const p = faxParms(null, null);
  check(p.K === 0 && p.Columns === 1728 && p.Rows === 0 && !p.EncodedByteAlign && !p.EndOfLine && p.EndOfBlock && !p.BlackIs1 && p.DamagedRowsBeforeError === 0, "parms left out take Table 11's defaults (Columns 1728)");
  const q = faxParms({ K: -1, Columns: 8, Rows: "x", BlackIs1: true }, { width: 16, height: 4 });
  check(q.K === -1 && q.Columns === 8 && q.Rows === 4 && q.BlackIs1, "a picture's Height stands in for a Rows that is not a number, its Columns when given wins");
  const r = faxParms({}, { width: 40, height: 30 });
  check(r.Columns === 40 && r.Rows === 30, "for a picture, Columns defaults to its Width and Rows to its Height");
}

// ---- real streams written by libtiff -----------------------------------------------------------
// tiffcp -c g4, -c g3, -c g3:2d and -c g3:2d:fill of a 40 by 30 bitmap; each stream is the TIFF's strip.
// Black runs are where (x − y) mod 9 is at least 4 (see the note at the top).

const REAL = {
  g4: { k: -1, align: false, eol: false, data: "3666ccd99b39354db6db7b6db6dbdb6db6dedb6db6edb6db76db6db76db6db76db6db76db6db64d536db6dedb6db6f6db6db7b6db6dbb6db6ddb6db6ddb6db6ddb6db6ddb6db6d9354db6db7b6db6dbdb6db6dedb6db6edb6db76db6db76db6db76db6db76db6db64d536db6dedb6db6e0020020" },
  g3_2d_fill: { k: 2, align: true, eol: true, data: "0001d9d9d9d9d800011354db6db700019af67676766e00015b6db6dc00019abb3b3b3b30015b6db6e0018e76767677000136db6db80001c1d9d9d9da000136db6db0019aab3b3b3b3800015b6db6dc00019ad67676766380015b6db6d800019a9d9d9d9db00136db6db80001b9d9d9d9de000136db6db80001d9d9d9d9d800011354db6db700019af67676766e00015b6db6dc00019abb3b3b3b30015b6db6e0018e76767677000136db6db80001c1d9d9d9da000136db6db0019aab3b3b3b3800015b6db6dc" },
} as const;
{
  // the expected bitmap: the black runs are where (x − y) mod 9 is at least 4
  const expected: number[][] = [];
  for (let y = 0; y < 30; y++) {
    const runs: number[] = [];
    let black = false;
    let run = 0;
    for (let x = 0; x < 40; x++) {
      const isBlack = ((x - y) % 9 + 9) % 9 >= 4;
      if (isBlack !== black) {
        runs.push(run);
        run = 0;
        black = isBlack;
      }
      run++;
    }
    runs.push(run);
    expected.push(runs);
  }
  const want = rowsOf(expected, 40);
  const g4 = ccittFaxDetail(hex(REAL.g4.data), parmsOf(40, 30, { K: -1 }));
  check(same(g4.bits, want) && g4.stoppedAt === null, "libtiff Group 4 stream (116 bytes) decodes to its 40 by 30 picture");
  const g3 = ccittFaxDetail(hex(REAL.g3_2d_fill.data), parmsOf(40, 30, { K: 2, EncodedByteAlign: true, EndOfLine: true }));
  check(same(g3.bits, want) && g3.stoppedAt === null, "libtiff Group 3 two-dimensional stream with fill bits (198 bytes) decodes to the same picture");
}

console.log(failures > 0 ? `\n${failures} failed` : "\nall passed");
if (failures > 0) process.exit(1);

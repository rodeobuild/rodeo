// Checks the JT 9 topologically compressed rep, codec step by codec step, against values worked out by hand from
// the spec and svr2kos2's reference (see jtTopoMesh.ts). Run from web/:
//   npx tsx src/import/jtTopoMesh.check.ts
// The public files are proved separately (see docs/formats/jt.md): the 9.5 example block gives the 8.1 block's 12
// triangles and box, and the plate's three parts give the 8.0 twin's boxes.

import { bitFieldWidth, decodeBitlength2, decodeTopology, dequantizeCode, readCdp9, type TopoStreams } from "./jtTopoMesh.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** Packs a string of '0' and '1' most significant bit first into bytes, zero-padded to a whole byte. */
function bitsToBytes(bits: string): Uint8Array {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) if (bits[i] === "1") out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}

/** A little-endian byte builder for the packets. */
class Bytes {
  readonly out: number[] = [];
  i32(v: number): this {
    for (let i = 0; i < 4; i++) this.out.push((v >>> (8 * i)) & 0xff);
    return this;
  }
  u8(v: number): this {
    this.out.push(v & 0xff);
    return this;
  }
  raw(bytes: ArrayLike<number>): this {
    for (let i = 0; i < bytes.length; i++) this.out.push(bytes[i]);
    return this;
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.out);
  }
}

// --- widths --------------------------------------------------------------------------------------------------------

check(bitFieldWidth(0) === 0, "width: a range of zero needs no bits");
check(bitFieldWidth(1) === 1 && bitFieldWidth(3) === 2 && bitFieldWidth(4) === 3, "width: 1, 3 and 4 need 1, 2 and 3 bits");
check(bitFieldWidth(255) === 8, "width: 255 needs 8 bits");

// --- BITLENGTH Decode2: fixed width -----------------------------------------------------------------------------------

// flag 0 (fixed); min bits 2 ("000010"); max bits 4 ("000100"); min symbol 1 in 2 bits ("01"); max symbol 4 in 4 bits
// ("0100"); the width is that of 4 - 1 = 3, two bits; three values "00", "01", "10" plus the minimum 1 give 1, 2, 3.
const fixed = "0" + "000010" + "000100" + "01" + "0100" + "00" + "01" + "10";
check(fixed.length === 25, "BITLENGTH fixed: the hand-built codetext is 25 bits");
const fixedOut = decodeBitlength2(bitsToBytes(fixed), 25, 3);
check(JSON.stringify(fixedOut) === "[1,2,3]", `BITLENGTH fixed: values 1, 2, 3 (got ${JSON.stringify(fixedOut)})`);
check(throwsWith(() => decodeBitlength2(bitsToBytes(fixed), 26, 3), "did not use all its bits"),
  "BITLENGTH fixed: a bit length longer than the values is refused");

// --- BITLENGTH Decode2: variable width ----------------------------------------------------------------------------------

// flag 1; mean 10 in 32 bits; value bits 3 ("011"); run bits 2 ("010"); a width delta of 2 ("010") gives width 2; a
// run of 3 ("11") of values "01", "10", "00" each read at width 2 and added to 10: 11, 8, 10.
const meanBits = (10 >>> 0).toString(2).padStart(32, "0");
const variable = "1" + meanBits + "011" + "010" + "010" + "11" + "01" + "10" + "00";
check(variable.length === 50, "BITLENGTH variable: the hand-built codetext is 50 bits");
const variableOut = decodeBitlength2(bitsToBytes(variable), 50, 3);
check(JSON.stringify(variableOut) === "[11,8,10]", `BITLENGTH variable: values 11, 8, 10 (got ${JSON.stringify(variableOut)})`);

// --- the CDP2 framing -------------------------------------------------------------------------------------------------

const nullPacket = new Bytes().i32(2).u8(0).i32(8).i32(5).i32(-1).bytes();
const nullOut = readCdp9({ bytes: nullPacket, pos: 0 });
check(JSON.stringify(nullOut) === "[5,-1]", `CDP2 NULL: stored integers 5 and -1 (got ${JSON.stringify(nullOut)})`);

const emptyPacket = new Bytes().i32(0).bytes();
const emptyS = { bytes: emptyPacket, pos: 0 };
check(readCdp9(emptyS).length === 0 && emptyS.pos === 4, "CDP2: a value count of zero is an empty packet of 4 bytes");

// Chopper: 2 values, chop bits 2, bias 10, span 4; MSB parts [1, 2] and LSB parts [3, 0] give
// (3 | 1 << 2) + 10 = 17 and (0 | 2 << 2) + 10 = 18.
const msb = new Bytes().i32(2).u8(0).i32(8).i32(1).i32(2);
const lsb = new Bytes().i32(2).u8(0).i32(8).i32(3).i32(0);
const chopPacket = new Bytes().i32(2).u8(4).u8(2).i32(10).u8(4).raw(msb.bytes()).raw(lsb.bytes()).bytes();
const chopOut = readCdp9({ bytes: chopPacket, pos: 0 });
check(JSON.stringify(chopOut) === "[17,18]", `CDP2 chopper: 17 and 18 (got ${JSON.stringify(chopOut)})`);

// BITLENGTH in a packet: 3 values, codetext of 25 bits in one little-endian word (its bytes reversed in the file).
const cText = new Uint8Array(4);
cText.set(bitsToBytes(fixed));
const word = [cText[3], cText[2], cText[1], cText[0]];
const bitPacket = new Bytes().i32(3).u8(1).i32(25).raw(word).bytes();
const bitOut = readCdp9({ bytes: bitPacket, pos: 0 });
check(JSON.stringify(bitOut) === "[1,2,3]", `CDP2 BITLENGTH: 1, 2, 3 from the file's word (got ${JSON.stringify(bitOut)})`);
check(throwsWith(() => readCdp9({ bytes: new Bytes().i32(1).u8(2).bytes(), pos: 0 }), "is not read"),
  "CDP2: a Huffman codec is refused as not read in JT 9");

// --- the uniform quantiser --------------------------------------------------------------------------------------------

check(dequantizeCode(0, -1, 1, 2) === -1, "quantiser: code 0 is the minimum");
check(dequantizeCode(3, -1, 1, 2) === 1, "quantiser: the top code 3 of 2 bits is the maximum");
check(Math.abs(dequantizeCode(1, -1, 1, 2) - -1 / 3) < 1e-12, "quantiser: code 1 of 2 bits is -1/3");
check(dequantizeCode(5, 2, 2, 8) === 2, "quantiser: a zero range gives the minimum");

// --- the mesh decoder on one triangle --------------------------------------------------------------------------------
//
// One mesh triangle is one dual vertex of valence 3. Its three corners are dual faces of degree 1 (each mesh vertex
// has one face). Slot 0 reads the degree stream for context 1 (no known faces, total 0 = 0 * 6), slots 1 and 2 read
// context 0 (fewer known degrees than 6 per face). Each new face reads one attribute mask from context 0 (degree 1
// minus 2 clamps to 0). The ring of the dual vertex is then faces 0, 1, 2: the triangle [0, 1, 2].

const triangle: TopoStreams = {
  degrees: [[1, 1], [1], [], [], [], [], [], []],
  valences: [3],
  groups: [0],
  flags: [0],
  masks30: [[0, 0, 0], [], [], [], [], [], [], []],
  masks30Next: [],
  masks4: [],
  highMasks: [],
  splitFaces: [],
  splitPositions: [],
};
const tri = decodeTopology(triangle);
check(JSON.stringify(tri.rings) === "[[0,1,2]]", `mesh: one triangle's ring is 0, 1, 2 (got ${JSON.stringify(tri.rings)})`);
check(tri.vertexCount === 3, "mesh: three coordinates for the three corners");
check(throwsWith(() => decodeTopology({ ...triangle, valences: [3, 3] }), "ran out of face degrees"),
  "mesh: a second valence with no degrees is refused");
check(throwsWith(() => decodeTopology({ ...triangle, masks30: [[0, 0], [], [], [], [], [], [], []] }), "attribute-mask"),
  "mesh: a mask stream one short is refused (every symbol must be used)");

console.log(failures === 0 ? "all JT topology checks passed" : `${failures} JT topology check(s) failed`);
if (failures > 0) process.exitCode = 1;

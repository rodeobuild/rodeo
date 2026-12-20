// Checks the JT reader under Node. Run from web/:
//   npx tsx packages/jt/src/jt.check.ts
// Everything below is built in code: a JT 8.1 header with its table of contents and one uncompressed segment, a
// Tri-Strip Set Shape LOD for the vertex-based form (unquantised), the BITLENGTH codec against values worked out by
// hand from the prefix rule (JT 10.0 reference, section 13.2.2), the NULL codec, and the residual predictors. Files
// that cannot be read are refused with a clear error. JT_SAMPLES=<folder> also walks a folder of public JT files,
// one row per file (version, segments by type, parts, triangles, what was skipped).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { censusJt, jtUnitFactorMm, parseJt, readJtFile, readTriStripJt8 } from "./read.ts";
import { CDP_BITLENGTH, CDP_HUFFMAN, CDP_NULL, JtBitReader, decodeBitlength, readCdp, unpackResiduals } from "./jtCodecs.ts";
import { faceCount } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** Whether `f` throws an Error whose message contains `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** A little-endian byte builder for the test files. */
class Out {
  bytes: number[] = [];
  u8(v: number): this { this.bytes.push(v & 0xff); return this; }
  i16(v: number): this { this.u8(v); this.u8(v >> 8); return this; }
  i32(v: number): this { for (let i = 0; i < 4; i++) this.u8(v >> (8 * i)); return this; }
  u64(v: number): this { this.i32(v); return this.i32(Math.floor(v / 2 ** 32)); }
  f32(v: number): this { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v, true); for (let i = 0; i < 4; i++) this.u8(b.getUint8(i)); return this; }
  guid(seed: number): this { for (let i = 0; i < 16; i++) this.u8(seed + i); return this; }
  raw(b: number[]): this { this.bytes.push(...b); return this; }
  get length(): number { return this.bytes.length; }
  array(): Uint8Array { return Uint8Array.from(this.bytes); }
}

// --- 1. Header, table of contents and one segment -----------------------------------------------------------------
{
  const SEG_ID = 0x40;
  const LSG_ID = 0x90; // no segment carries it, so no LSG is walked here
  const payload = new Out().i32(16).raw(new Array(16).fill(0)).bytes; // an end-of-elements marker alone
  const seg = new Out().guid(SEG_ID).i32(6).i32(24 + payload.length).raw(payload);
  const segOffset = 105; // the header is 105 bytes: the LSG segment id ends at 105
  const tocOffset = segOffset + seg.length;
  const head = new Out();
  const text = "Version 8.1 JT test file";
  for (let i = 0; i < 80; i++) head.u8(i < text.length ? text.charCodeAt(i) : 0x20);
  head.u8(0).i32(0).i32(tocOffset).guid(LSG_ID);
  const toc = new Out().i32(1).guid(SEG_ID).i32(segOffset).i32(seg.length).i32(6 << 24);
  const file = head.raw(seg.bytes).raw(toc.bytes).array();

  const jt = readJtFile(file);
  check(jt.version === "8.1", "header: version 8.1 read from the 80-byte version line");
  check(jt.segments.length === 1, "TOC: one entry read");
  const s = jt.segments[0];
  check(s.type === 6 && s.compression === "none", "segment: type 6 read from the TOC and its own header, uncompressed");
  check(s.payload !== null && s.payload.length === payload.length, "segment: payload is the bytes after its 24-byte header");
  check(s.elements.length === 0, "segment: an end-of-elements marker alone gives no elements");
  const cen = censusJt(jt);
  check(cen.version === "8.1" && cen.segments.length === 1 && cen.segments[0].type === 6 && cen.segments[0].count === 1, "census: one segment of type 6 counted under version 8.1");
  check(throwsWith(() => readJtFile(new Uint8Array(120)), "not a JT file"), "header: a file with no version line is refused");
  check(throwsWith(() => readJtFile(file.slice(0, 60)), "too short"), "header: a truncated file is refused");
  const badType = file.slice();
  badType[segOffset + 16] = 7; // the segment's own type no longer matches its TOC entry
  check(throwsWith(() => readJtFile(badType), "does not match its table entry"), "TOC: a segment whose type disagrees with the TOC is refused");
  check(throwsWith(() => parseJt(file), "logical scene graph"), "parse: a file with no LSG segment says so, not a silent empty model");
}

// --- 2. Tri-Strip Set Shape LOD, vertex-based and unquantised ---------------------------------------------------
{
  // Four vertices in one strip: the two triangles are (0,1,2) and then (2,1,3), its winding turned back.
  const verts = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0];
  const body = new Out()
    .i16(1).i32(0).raw([0, 0, 0, 0]) // the shape LOD: version, binding, quantisation
    .i16(0)                          // the tri-strip's version
    .i16(1).u8(0).u8(0).u8(0).u8(0).u8(0).raw([0, 0]) // vertex-based rep: version, bindings, bits 0, factor, tex/colour bits
    .u8(CDP_NULL).i32(1).i32(0)      // strip starts: one strip at vertex 0
    .i32(verts.length * 4).i32(-verts.length * 4);
  for (const v of verts) body.f32(v);
  const faces = readTriStripJt8(body.array());
  check(faces.length === 2, "tri-strip: a four-vertex strip gives two triangles");
  check(faces.length === 2 && faces[0].join(",") === "0,0,0,1,0,0,0,1,0" && faces[1].join(",") === "0,1,0,1,0,0,1,1,0", "tri-strip: triangle corners in strip order, alternating winding");
}

// --- 3. BITLENGTH codec against values worked out by hand -------------------------------------------------------
{
  // Value 1 at width 2: prefix "1 1 0" (widen by two, stop), then "01".
  // Value -1 at width 2: prefix "0" (keep), then "11".
  // Value 0 at width 0: prefix "1 0 1" (narrow by two, stop), no bits.
  // Bits: 11001 011 101, eleven bits, packed from the top of the first byte.
  const bits = new JtBitReader(Uint8Array.from([0xcb, 0xa0]), 11);
  const values = decodeBitlength(bits);
  check(values.length === 3 && values[0] === 1 && values[1] === -1 && values[2] === 0, "BITLENGTH: prefix widths decode to 1, -1, 0");
  check(bits.position === 11, "BITLENGTH: every bit of the codetext is used");
  check(throwsWith(() => new JtBitReader(Uint8Array.from([0x00]), 9), "shorter than its bit length"), "BITLENGTH: a codetext shorter than its bit length is refused");
}

// --- 4. The NULL codec and the CDP envelope -------------------------------------------------------------------------
{
  const bytes = new Out().u8(CDP_NULL).i32(2).i32(5).i32(-7).array();
  const got = readCdp({ bytes, pos: 0 });
  check(got.length === 2 && got[0] === 5 && got[1] === -7, "CDP: the NULL codec gives its stored integers");
  // The codetext word 0xcba00000 is stored little-endian in the file: bytes 00 00 a0 cb.
  const bl = new Out().u8(CDP_BITLENGTH).i32(11).i32(3).i32(1).u8(0).u8(0).u8(0xa0).u8(0xcb).array();
  const got2 = readCdp({ bytes: bl, pos: 0 });
  check(got2.join(",") === "1,-1,0", "CDP: the BITLENGTH codec reads its codetext word (little-endian in the file)");
  check(throwsWith(() => readCdp({ bytes: new Out().u8(4).array(), pos: 0 }), "codec type 4 is not read"), "CDP: the chopper codec (type 4) is refused, so its shape is skipped");

  // A Huffman CDP by hand. One probability table of two entries (symbol codes 2 and 3, i.e. symbols 0 and 1): the
  // first has occurrence 1 and value 11, the second occurrence 3 and value 12. The Huffman tree joins them: a set bit
  // goes to the first entry, a clear bit to the second. The codetext 1 0 1 therefore gives 11, 12, 11.
  const bitsOut: number[] = [];
  const put = (v: number, n: number): void => {
    for (let i = n - 1; i >= 0; i--) bitsOut.push(Math.floor(v / 2 ** i) % 2);
  };
  put(2, 32); // entries in the table
  put(2, 6); put(2, 6); put(2, 6); put(0, 6); // symbol bits, occurrence bits, value bits, next-table bits (first table)
  put(10, 32); // minimum value
  put(2, 2); put(1, 2); put(1, 2); // entry: symbol code 2, occurrence 1, value 1 (11 with the minimum)
  put(3, 2); put(3, 2); put(2, 2); // entry: symbol code 3, occurrence 3, value 2 (12)
  while (bitsOut.length % 8 !== 0) bitsOut.push(0);
  const tableBytes: number[] = [];
  for (let i = 0; i < bitsOut.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = b * 2 + bitsOut[i + k];
    tableBytes.push(b);
  }
  const huff = new Out().u8(CDP_HUFFMAN).u8(1).raw(tableBytes).i32(0) // one table, then no out-of-band values
    .i32(3).i32(3).i32(1).raw([0, 0, 0, 0xa0]); // codetext length 3 bits, 3 values, one word (0xa0000000 little-endian)
  const huffGot = readCdp({ bytes: huff.array(), pos: 0 });
  check(huffGot.join(",") === "11,12,11", "CDP: a Huffman CDP built by hand gives 11, 12, 11 (tree bits 1, 0, 1)");
}

// --- 5. Residual predictors --------------------------------------------------------------------------------------
{
  check(unpackResiduals([1, 2, 3, 4, 5], "lag1").join(",") === "1,2,3,4,9", "predictor lag1: residual plus the value before");
  check(unpackResiduals([1, 2, 3, 4, 0], "stride1").join(",") === "1,2,3,4,5", "predictor stride1: residual plus the straight-line guess");
  check(unpackResiduals([1, 2, 3, 4, 0], "stripIndex").join(",") === "1,2,3,4,5", "predictor stripIndex: small slope continues, residual plus guess");
  check(unpackResiduals([9, 8, 7, 6, 0], "null").join(",") === "9,8,7,6,0", "predictor null: residuals kept as they are");
}

// --- 5b. Units named by JT_PROP_MEASUREMENT_UNITS -------------------------------------------------------------------
{
  check(jtUnitFactorMm("Millimeters") === 1 && jtUnitFactorMm(" millimetres ") === 1, "units: millimetres (either spelling, any case or spaces) are 1 mm");
  check(jtUnitFactorMm("Meters") === 1000 && jtUnitFactorMm("centimeters") === 10, "units: metres are 1000 mm, centimetres 10 mm");
  check(jtUnitFactorMm("inches") === 25.4 && jtUnitFactorMm("feet") === 304.8 && jtUnitFactorMm("mils") === 0.0254, "units: inch 25.4 mm, foot 304.8 mm, mil 0.0254 mm");
  check(jtUnitFactorMm("furlongs") === undefined, "units: a name not in the reference's list is not guessed");
}

// --- 6. Public files, when a folder is named --------------------------------------------------------------------
const folder = process.env.JT_SAMPLES;
if (folder) {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.toLowerCase().endsWith(".jt")) files.push(p);
    }
  };
  walk(folder);
  for (const f of files.sort()) {
    const name = f.slice(folder.length + 1);
    try {
      const bytes = new Uint8Array(readFileSync(f));
      const census = censusJt(readJtFile(bytes));
      const m = parseJt(bytes);
      const tris = m.parts.reduce((a, p) => a + faceCount(p), 0);
      const seg = census.segments.map((t) => `type ${t.type} x${t.count} (${Object.keys(t.compressed).join("/")})`).join("; ");
      const els = Object.entries(census.elements).map(([k, v]) => `${k} x${v.count}`).join("; ");
      console.log(`row  ${name} | JT ${census.version} | segments: ${seg} | elements: ${els} | parts ${m.parts.length} | triangles ${tris} | skipped ${JSON.stringify(m.skipped)} | units ${m.frame?.mm ?? "none"} mm | warnings ${(m.warnings ?? []).length} | lzma segments ${census.lzmaSegments}`);
    } catch (e) {
      console.log(`row  ${name} | refused: ${(e as Error).message}`);
    }
  }
}

console.log(failures === 0 ? "all JT checks passed" : `${failures} JT check(s) failed`);
process.exit(failures === 0 ? 0 : 1);

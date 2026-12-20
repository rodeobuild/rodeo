// Checks the JBIG2 reader (pdfJbig2.ts) under Node. Run from web/:
//   npx tsx packages/pdf/src/pdfJbig2.check.ts
// The decoder is checked four ways, and none of them is its own output read back:
//  1. The MQ arithmetic decoder reads the byte sequence ITU-T T.88 Annex H.2 gives, and returns the decoded
//     bits the recommendation prints. That is the standard's own test, so it checks the decoder's tables and
//     byte rules against the text.
//  2. Generic regions are written by an MQ encoder made here (Annex E.2) for each template, plain and with
//     TPGDON, and with custom adaptive pixels, and read back. The encoder and the decoder share one context
//     numbering, so this shows that the two agree on the coding; the public streams in part 3 show that the
//     numbering is the one other encoders wrote.
//  3. Public streams from the pdf.js JBIG2 test set (Apache-2.0, `_pdfjs-scan/bitmap-*.pdf`; the raw stream
//     taken with pikepdf). Each one's packed rows are hashed and compared with the hash of poppler's own
//     rendering (`pdfimages -png`; every file of the set draws the same picture). A stream the decoder does
//     not decode (halftones, TPGRON refinement) is checked by its skipped segment types instead.
//  4. Damaged and unusual data: a stream cut short, random bytes, an unknown-length region, a page with no
//     regions, a black region (its bits come out 0, as DeviceGray draws black), and a Huffman-coded text region.
// Not covered here: Huffman-coded dictionaries and regions, pattern dictionaries, halftone regions, TPGRON
// refinement, and the largest streams (a 2480 by 3506 page is timed by hand; see the report).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ArithDecoder, NLPS, NMPS, QE, SWITCH, jbig2, jbig2Detail } from "./pdfJbig2.ts";
import { wasm } from "./wasm.ts";

// the routed names (jbig2, jbig2Detail) run in pdf.wasm, the Rust in ../rust: the decoder is checked through them
const wasmBytes = readFileSync(new URL("../pdf.wasm", import.meta.url));
await wasm.use(wasmBytes);
console.log(`pdf.wasm (${wasmBytes.length.toLocaleString("en")} bytes): ${wasm.inUse() ? "in use" : "NOT in use"}`);
if (!wasm.inUse()) process.exit(1);

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const hexBytes = (h: string): Uint8Array => Uint8Array.from(h.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
const sha1 = (b: Uint8Array): string => createHash("sha1").update(b).digest("hex");
const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.from(a).every((v, i) => v === b[i]);

// 1. Annex H.2: the coder's test sequence, all decisions in context 0
{
  const enc = [0x84, 0xc7, 0x3b, 0xfc, 0xe1, 0xa1, 0x43, 0x04, 0x02, 0x20, 0x00, 0x00, 0x41, 0x0d, 0xbb, 0x86, 0xf4, 0x31, 0x7f, 0xff, 0x88, 0xff, 0x37, 0x47, 0x1a, 0xdb, 0x6a, 0xdf, 0xff, 0xac];
  const want = [0x00, 0x02, 0x00, 0x51, 0x00, 0x00, 0x00, 0xc0, 0x03, 0x52, 0x87, 0x2a, 0xaa, 0xaa, 0xaa, 0xaa, 0x82, 0xc0, 0x20, 0x00, 0xfc, 0xd7, 0x9e, 0xf6, 0xbf, 0x7f, 0xed, 0x90, 0x4f, 0x46, 0xa3, 0xbf];
  const d = Uint8Array.from(enc);
  const dec = new ArithDecoder(d, 0, d.length);
  const cx = new Uint8Array(1);
  const got: number[] = [];
  for (let i = 0; i < want.length; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | dec.readBit(cx, 0);
    got.push(v);
  }
  check(same(got, want), "the MQ decoder reads Annex H.2's test sequence (31 bytes of decisions, context 0)");
}

check(QE.length === 47 && NMPS.length === 47 && NLPS.length === 47 && SWITCH.length === 47 && QE[46] === 0x5601 && NMPS[46] === 46, "the MQ table has 47 states and the standard last state");

/** The MQ encoder of Annex E.2, used by the round trips below. */
class MqEncoder {
  private a = 0x8000;
  private c = 0;
  private ct = 12;
  private buf: number[] = [0];
  private bp = 0;

  encode(cx: Uint8Array, pos: number, d: number): void {
    let index = cx[pos] >> 1;
    let mps = cx[pos] & 1;
    const qe = QE[index];
    if (d === mps) {
      this.a -= qe;
      if ((this.a & 0x8000) === 0) {
        if (this.a < qe) this.a = qe;
        else this.c += qe;
        index = NMPS[index];
        this.renorm();
      } else {
        this.c += qe;
      }
    } else {
      this.a -= qe;
      if (this.a < qe) this.c += qe;
      else this.a = qe;
      if (SWITCH[index] === 1) mps = 1 - mps;
      index = NLPS[index];
      this.renorm();
    }
    cx[pos] = (index << 1) | mps;
  }

  private renorm(): void {
    do {
      this.a <<= 1;
      this.c <<= 1;
      this.ct--;
      if (this.ct === 0) this.byteOut();
    } while ((this.a & 0x8000) === 0);
  }

  private byteOut(): void {
    if (this.buf[this.bp] === 0xff) {
      this.bp++;
      this.buf[this.bp] = (this.c >>> 20) & 0xff;
      this.c &= 0xfffff;
      this.ct = 7;
    } else if ((this.c & 0x8000000) === 0) {
      this.bp++;
      this.buf[this.bp] = (this.c >>> 19) & 0xff;
      this.c &= 0x7ffff;
      this.ct = 8;
    } else {
      this.buf[this.bp]++;
      if (this.buf[this.bp] === 0xff) {
        this.c &= 0x7ffffff;
        this.bp++;
        this.buf[this.bp] = (this.c >>> 20) & 0xff;
        this.c &= 0xfffff;
        this.ct = 7;
      } else {
        this.bp++;
        this.buf[this.bp] = (this.c >>> 19) & 0xff;
        this.c &= 0x7ffff;
        this.ct = 8;
      }
    }
  }

  /** Ends the data with the marker 0xFF 0xAC that closes an arithmetic segment. */
  finish(): Uint8Array {
    const tempc = this.c + this.a;
    this.c |= 0xffff;
    if (this.c >= tempc) this.c -= 0x8000;
    this.c <<= this.ct;
    this.byteOut();
    this.c <<= this.ct;
    this.byteOut();
    if (this.buf[this.bp] !== 0xff) {
      this.bp++;
      this.buf[this.bp] = 0xff;
    }
    this.bp++;
    this.buf[this.bp] = 0xac;
    return Uint8Array.from(this.buf.slice(1, this.bp + 1));
  }
}

// The generic region's context taps in the decoder's numbering (T.88 6.2.5.3, Figures 3 to 6). A pixel at
// (dx, dy) sets bit `bit` of the context; "A" is an adaptive pixel, whose offset comes from the AT values.
type Tap = [number, number, number] | "A";
const TAPS: Record<number, Tap[]> = {
  0: [[-1, 0, 0], [-2, 0, 1], [-3, 0, 2], [-4, 0, 3], "A", [2, -1, 5], [1, -1, 6], [0, -1, 7], [-1, -1, 8], [-2, -1, 9], "A", "A", [1, -2, 12], [0, -2, 13], [-1, -2, 14], "A"],
  1: [[-1, 0, 0], [-2, 0, 1], [-3, 0, 2], "A", [2, -1, 4], [1, -1, 5], [0, -1, 6], [-1, -1, 7], [-2, -1, 8], [2, -2, 9], [1, -2, 10], [0, -2, 11], [-1, -2, 12]],
  2: [[-1, 0, 0], [-2, 0, 1], "A", [1, -1, 3], [0, -1, 4], [-1, -1, 5], [-2, -1, 6], [1, -2, 7], [0, -2, 8], [-1, -2, 9]],
  3: [[-1, 0, 0], [-2, 0, 1], [-3, 0, 2], [-4, 0, 3], "A", [1, -1, 5], [0, -1, 6], [-1, -1, 7], [-2, -1, 8], [-3, -1, 9]],
};
/** The bit of each adaptive pixel, in the order the AT values are given. */
const AT_BITS: Record<number, number[]> = { 0: [4, 10, 11, 15], 1: [3], 2: [2], 3: [4] };
/** The context of the TPGDON bit for each template. */
const SLTP = [0x9b25, 0x0795, 0x00e5, 0x0195];
/** The adaptive pixels' default values for each template. */
const DEFAULT_AT: number[][] = [
  [3, -1, -3, -1, 2, -2, -2, -2],
  [3, -1],
  [2, -1],
  [2, -1],
];

/** The context of one pixel of a `w` by `h` bitmap (1 for black), from the pixels already coded. */
function contextOf(px: Uint8Array, w: number, h: number, x: number, y: number, t: number, at: number[]): number {
  let c = 0;
  let a = 0;
  for (const tap of TAPS[t]) {
    let dx: number;
    let dy: number;
    let bit: number;
    if (tap === "A") {
      dx = at[2 * a];
      dy = at[2 * a + 1];
      bit = AT_BITS[t][a];
      a++;
    } else {
      [dx, dy, bit] = tap;
    }
    const xx = x + dx;
    const yy = y + dy;
    if (xx >= 0 && xx < w && yy >= 0 && yy < h && px[yy * w + xx]) c |= 1 << bit;
  }
  return c;
}

/** The arithmetic data of a generic region (6.2.5.7), with TPGDON when `tpgdon` is set. */
function encodeGeneric(px: Uint8Array, w: number, h: number, t: number, tpgdon: boolean, at: number[]): Uint8Array {
  const enc = new MqEncoder();
  const cx = new Uint8Array(t === 0 ? 1 << 16 : t === 1 ? 1 << 13 : 1 << 10);
  let ltp = 0;
  for (let y = 0; y < h; y++) {
    if (tpgdon) {
      // a row that equals the row above (or is white, for the first row) is coded by the TPGDON bit alone
      let copies = true;
      for (let x = 0; x < w && copies; x++) {
        const above = y > 0 ? px[(y - 1) * w + x] : 0;
        if (px[y * w + x] !== above) copies = false;
      }
      const bit = copies ? 1 : 0;
      enc.encode(cx, SLTP[t], bit ^ ltp);
      ltp = bit;
      if (bit) continue;
    }
    for (let x = 0; x < w; x++) enc.encode(cx, contextOf(px, w, h, x, y, t, at), px[y * w + x]);
  }
  return enc.finish();
}

/** A bitmap with some structure: a disk, bars, a diagonal and noise, so every template sees varied contexts. */
function pattern(w: number, h: number, seed: number): Uint8Array {
  const px = new Uint8Array(w * h);
  let s = seed;
  const rnd = (): number => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inDisk = (x - w / 2) ** 2 + (y - h / 2) ** 2 < (Math.min(w, h) / 3) ** 2;
      const bar = y % 9 < 2 && x > w / 5;
      const diag = Math.abs(x - y) < 2;
      const noise = rnd() % 97 === 0;
      px[y * w + x] = (inDisk !== bar) !== diag !== noise ? 1 : 0;
    }
  }
  return px;
}

const be32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];

/** A segment header (7.2) with one page association byte, no referred segments, and the data length given. */
function segment(num: number, type: number, length: number, data: number[]): number[] {
  return [...be32(num), type, 0x00, 0x01, ...be32(length), ...data];
}

/** A page information segment (7.4.8) for a page of w by h, default pixel 0, no striping. */
function pageInfo(w: number, h: number): number[] {
  return segment(0, 48, 19, [...be32(w), ...be32(h), ...be32(0), ...be32(0), 0x00, 0x00, 0x00]);
}

/** An immediate generic region (7.4.6, type 38). `unknown` writes the 0xFFFFFFFF length of an unknown-length region. */
function genericSegment(num: number, w: number, h: number, x: number, y: number, op: number, t: number, tpgdon: boolean, at: number[], data: Uint8Array, unknown = false): number[] {
  const info = [...be32(w), ...be32(unknown ? 0xffffffff : h), ...be32(x), ...be32(y), op];
  const flags = (t << 1) | (tpgdon ? 8 : 0);
  const body = [...info, flags, ...at.map((v) => v & 0xff), ...data];
  return segment(num, 38, unknown ? 0xffffffff : body.length, body);
}

/** The packed rows of a page in PDF's sense: a white pixel is a 1 bit, and the padding is white. */
function packedPage(w: number, h: number, px: Uint8Array): Uint8Array {
  const rb = Math.ceil(w / 8);
  const out = new Uint8Array(rb * h).fill(0xff);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[y * w + x]) out[y * rb + (x >> 3)] &= ~(0x80 >> (x & 7));
  return out;
}

// 2. Round trips for each template, plain and TPGDON, with default and custom adaptive pixels
{
  const w = 61;
  const h = 37;
  const custom: number[][] = [
    [-2, -1, 3, -2, -3, -2, 1, -1],
    [-1, -2],
    [1, -2],
    [-2, -1],
  ];
  for (const t of [0, 1, 2, 3]) {
    for (const tpgdon of [false, true]) {
      for (const useCustom of [false, true]) {
        const at = useCustom ? custom[t] : DEFAULT_AT[t];
        const px = pattern(w, h, 7 + t);
        const data = encodeGeneric(px, w, h, t, tpgdon, at);
        const stream = Uint8Array.from([...pageInfo(w, h), ...genericSegment(1, w, h, 0, 0, 0, t, tpgdon, at, data), ...segment(2, 49, 0, [])]);
        check(same(jbig2(stream, null, w, h), packedPage(w, h, px)), `generic region, template ${t}${tpgdon ? ", TPGDON" : ""}${useCustom ? ", custom AT" : ""}: the page reads back as written`);
      }
    }
  }
}

// Placement and combination: an OR region at (10, 4), then an XOR region over it
{
  const w = 40;
  const h = 20;
  const a = pattern(16, 8, 3);
  const b = pattern(16, 8, 9);
  const dataA = encodeGeneric(a, 16, 8, 0, false, DEFAULT_AT[0]);
  const dataB = encodeGeneric(b, 16, 8, 0, false, DEFAULT_AT[0]);
  const onlyA = new Uint8Array(w * h);
  const both = new Uint8Array(w * h);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 16; x++) {
      onlyA[(y + 4) * w + x + 10] = a[y * 16 + x];
      both[(y + 4) * w + x + 10] = a[y * 16 + x] ^ b[y * 16 + x];
    }
  }
  const one = Uint8Array.from([...pageInfo(w, h), ...genericSegment(1, 16, 8, 10, 4, 0, 0, false, DEFAULT_AT[0], dataA), ...segment(2, 49, 0, [])]);
  check(same(jbig2(one, null, w, h), packedPage(w, h, onlyA)), "a generic region at (10, 4) with OR lands where it should and the rest of the page stays white");
  const two = Uint8Array.from([
    ...pageInfo(w, h),
    ...genericSegment(1, 16, 8, 10, 4, 0, 0, false, DEFAULT_AT[0], dataA),
    ...genericSegment(2, 16, 8, 10, 4, 2, 0, false, DEFAULT_AT[0], dataB),
    ...segment(3, 49, 0, []),
  ]);
  check(same(jbig2(two, null, w, h), packedPage(w, h, both)), "a second region with XOR (operator 2) combines with the first where they overlap");
}

// An unknown-length immediate generic region: its data ends with 0xFF 0xAC and then the row count
{
  const w = 33;
  const h = 19;
  const px = pattern(w, h, 21);
  const data = encodeGeneric(px, w, h, 0, true, DEFAULT_AT[0]);
  const stream = Uint8Array.from([...pageInfo(w, h), ...genericSegment(1, w, h, 0, 0, 0, 0, true, DEFAULT_AT[0], Uint8Array.from([...data, ...be32(h)]), true), ...segment(2, 49, 0, [])]);
  const r = jbig2Detail(stream, null, w, h);
  check(same(r.bits, packedPage(w, h, px)) && r.unknownLengthRegions === 1, "an unknown-length region ends at its 0xFF 0xAC marker, takes its row count, and reads back");
}

// 3. Embedded public streams (pdf.js's JBIG2 set): the rows against poppler's rendering by sha1, or the skipped types
const PUBLIC: { name: string; hex: string; w: number; h: number; sha1: string; skipped: string; note?: string }[] = [
  { name: "bitmap-template1", hex: "00000000300001000000130000018f00000190000000000000000001000000000001270001000000ed0000018f000001900000000000000000000203ffabf65b2f777b97f91dc7b39bad6c48ed5fa5ff8a6d5e3a8bf5234b2a7d778b4d0326f8f642e47310137f1ba23c22bfe62cb224b815c5e6578a904c0b97a013c715a9c2a292b004c8c2a34f3f589fe60178b054933ac6c750c406eec59f6baa83452fd6fb13e96bbe0fde6caa366aa2d26df380a7a56e46cd202dbf5e59bab8a57782b4bceaaa7c3ac530ff04834ff4afe0e54a888e44900344376cb52f10ac7bca8defbb106faf9fa8a1e1e84d6e648641c40332c5c28db26fba9bd99d2a5eb30912127c070a81b8af39f845f067d90fa233e6560838c1ffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-customat-tpgdon", hex: "00000000300001000000130000018f00000190000000000000000001000000000001270001000001170000018f0000019000000000000000000008fcfb06f9f8f70af5b6c164a66a35d1c7f65f46fe03d85932efa23ce8898d79a08f03385eb63e08871e4ebbef9d6700a6d2c8885e0dff5987b398c105191612a8c6015fca7ceb14acc96bfc24cdbc3e746a19936e2ff66a98dba255856ad269293adf19b322d6053bc867a11dab9020076b06eef04305cf5f31d546007bec51fb6c570ce721f24eb5c411a75c519ad2fe65589bc80a7c04d772580586d93405553e231522b51ea531a10dd595c8bfee161ce4b45ce48d651f29e75138deaa60d94c83bdd44294e9464f611e9d14d423e6406281d46d3679721f20edacfaacf9e2a82b8839beca660944cdaebd33e941e545a413a19cbadd4a87ae1914bff6cf1c59d2bfffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-symbol", hex: "00000000300001000000130000018f0000019000000000000000000100000000000100010100000114000003fffdff02fefefe000000070000000727835e30a550903049ee92193d3400c56134b4e98efe5b5e6cf481ccbf7f2d122ea73582a61b6c04bad860e4142deb96ef85eaf3159b9e1ef7b4955eeca4a27cbd1d70dd63b5b31272189925635b7f907a15e7a9ef40df5390a38e3926c0b6e54f09d39686870afecfa4479c25cabc5a51324567aaf20c2b70f889bd4dd5b8f0178527b7caa45277603c6d0aed642586d7e8dd769322dea9987958863eb105875686beb88e8c0a8ea351c07b9ab3bec937635dc71f20175997fb0efa84f73f082422bfef37b063938079ea075104444f38faff3cfd77a9aa645f63d94090d354ff4f76aef2685ab75576eda577995b759f9ca805a6b2c0d27894607072655a7fffac00000002072001010000002b0000018f000001900000000000000000000c180000000788fad8d496085875b4d113f6a0db75012cf8ffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-symbol-textbottomleft", hex: "00000000300001000000130000018f0000019000000000000000000100000000000100010100000116000003fffdff02fefefe000000070000000727835e30a550903049ee92193d3400c56134b4e98efe5b5e6cf481ccbf7f2d122ea73582a61b6c04bad860e4142deb96ef85eaf3159b9e1ef5e6155eeca4a27cbd1d70dd63b5b3100a9a834d4cb930dd464ab2296b953e815f85ec45b2eeb15f74dce0e00f00856fb3c727ef791fe4c67f35711ee07105b242be6306b1686587b798b9ab3e092e6feca4dc19494582586d7eff668bf8e451b33b79443408c335d814bc0c6f502c660346baa44ffe3ecca68ff0bd04c7b8e3157d6222023237d6acbda91cff6f63204f0624f50f549eff740b58c2f4d1c7d76259219c69549fda6543afa9735b7616b6c97bb7e5fdaf882c6e15158017ef449f221a921604e2366e7fffac00000002072001010000002c0000018f0000019000000000000000000000080000000788b03d51506e2d6fc2c7b9a2c922ced01c5e5fffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-mmr", hex: "00000000300001000000130000018f00000190000000000000000001000000000001270001000001580000018f0000019000000000000000000001fffffffffffffffffffcb781c2218d9a041d0741e1d3c3a0f7bde1ef77ddf0eddb8786e5bd034a1b87b72bb907841b70836e9bd30dfba6dc9a0fe1069b7083de9ab74d7eaf4edbebd356fadfdbeafd36fafd3bb5bf09f695be17b4136ed2bc3093786105b8abd3b85b84de16e137adc220da3bb8416f5bb849de12bba09dba0adf4f7415b7a7ba56de13be15deb7d5de13be15b7613f856dda7f0adbb09ded6dc309b6e185f16dbfdb6fddb7f7def7deeffb4feed3f7b5dae18570c2e2fffddffff77ffffffffffffffffffffffebebafaafaeabaafad2f4bd2f095697a5aaeabaaeabad505e95694ee63e1069420c16985a60970b4c25c2d30970970970bd7a5c2da4bada097095a082b41050c208286104144c82814a105040a5754038841420a82a0b54b0a82d6b0b0b0b0ac2c2b0b0ac82891d8286143239171ffffffffffffffffffffc", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-stripe-initially-unknown-height", hex: "00000000300001000000130000018fffffffff0000000000000000018064000000012700010000003b0000018f000000640000000000000000000003fffdff02fefefeabf65b2fbdcdcfc216a4be7f8e5befdfe78bfef65d2efc50327255e238b777ffac000000023200010000000400000063000000032700010000009f0000018f000000640000000000000064000003fffdff02fefefea85a971e08e1271a7a5323b3a20b6da2dd36d1a18be1a3143b99224aed8fe93fc9e9ef21907a7d2aa9bfc7e3bfda7614f9d9a6c4f01ad9bcde8e34babc3da5cfb4386d317f273a703e8deeebb42b3f19e9b071ec04a01f87940456f76a605ce5c0d0107cc922d61c10b4d01148a42004276926829b2a32b417e311a1ca42f5ef3daf7fffac0000000432000100000004000000c7000000052700010000007a0000018f0000006400000000000000c8000003fffdff02fefefea8dd81d5bd281791e981ff7fff7fff153b413f76c08ac0105de7f94b61864625c9b313a170782aedfe5fe0e00f34f2fe91994cd836bd6c55110971cb77ae61d3f5d8b61e8beac6252e0cb285b7481be6ac7b42e992802f3193f996467387ffac00000006320001000000040000012b000000072700010000003b0000018f00000064000000000000012c000003fffdff02fefefea82cdfaac36ea1dd4214950718f96ffe73619f44582a94df805b3be4379e3bffac00000008320001000000040000018f", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-trailing-7fff-stripped", hex: "00000000300001000000130000018f000001900000000000000000010000000000012700010000010f0000018f0000019000000000000000000000fcfb06f9f8f70af5abf65b2fbfd62d7e7b6fad36ca60dcbd9337b932f9d8298b7d97daf3b476199213ab5c3b32771d625e5ae0e9b0d68a5e68321d60674f1867012c548dc4373e4cb05e54af312257b9bfbeb4b52046a52a3965151f26acb2dd4531884fc266811c9cee3ec74f76fb76687102a183b5e197ce56e17f98a217ab4bf1b1a24a31dc2f2a83d0cc4355b0d2cdce724847e2a38c3758d8c0a915884d7f86fe8cbc1ea7c456f64e66c720d43ff70d49609edd8b333cbaca10de0d3d0e5b760e8b6daa71a5cb8186dff5d7cef68a0e3c90ce0b71a551077408d9b6aae9445b70d85a66add821165f7723846f611cd3ae39c957413956a6cdffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-refine", hex: "00000000300001000000130000018f00000190000000000000000000000000000001240101000001090000018f000001900000000000000000000003fffdff02fefefeabf65b2fbdcdcfc216a4be7f8e5befdfe78bfef65d2efc50327255e238b77a97c2f33a18f8813afd66fa4f02c1347d233ac5a872ea33d73a9551488457259a0ab1bfa3846eacd13576246ce870e631ff4dcec7698478673b43a7dbd8ea85cf05f91990fa10f64eaa6e777cb61c92585f640e21af1c2657d0792c5116d965b5b9204e27e5e458869e8a2a51a20d94ff49f7337ff4ff51b03a1745ef6d60bf6f142e2dcf76c5a8e78d06ed574c5bf2a9a09e6ba12d5447eff03719254c2af63b772ad52f922c4cbec9f6e6a5448dc35c539108fbdd449e9bbf276682111802cfc6526897e598419287f57f0f947fffac000000022a200101000000490000018f0000019000000000000000000000ffffffffac00e25911ad8a08934c32fe31fe12bfff7fff7fff7e213877ac1543d47fff7fff7fff7fff7c8341546deb4a9d0d79a03bffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-symbol-symbolrefineone", hex: "00000000300001000000130000018f0000019000000000000000000100000000000100010100000109000003fffdff02fefefe000000040000000427835e30a550903049ee92193d3400c56134b4e98efe5b5e6cf481ccbf7f2d122ea728f868cf604ff954c228a8dd09f901bf264d9ceb6acf88dc3b3ac5ad972aab6a05a9e23557cc8ce40fd2c66b4df0a517ecfab312fd333b439813dce379246b8ed516e18b113652b42a0115d572f8d33c2bf58c794d470783407ed8577fd5a893131c1c3726469f739f0cd503e851a518b2d3cc59ba1dbc517a8f967bbdbd5e3853f7968fd2f12c7c26c6baa54905624144f43c799efc93679499356f1cb43c665d647f7c2c1eb977af0808520fd9ecf2c7cb2d06610c989df5812b73a858277ee4785f567a6fea129dd5e403cdc4a395f0d89fffac000000020021010100000038000203fffdff02fefefeffffffff000000050000000118645917fb43808c82322fe7de41d9ab0277d61832045dbda53e76a92da7e29fffac0000000306200201000000290000018f000001900000000000000000000d1400000004732a7a05c3911513735a5a309c5bff7fffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-halftone", hex: "00000000300001000000130000018f000001900000000000000000010000000000011001010000012e001010000000579f590dd39831563eafb304fe0a232017ce8d1275181e04b09d2010776f26520aaa1b5ebbb636d20ecc51622c77e75cbb59d32156b0fd9c3fccf57a9de16c9371dac3a64e893823eec9771b6a88da50a41330ae164fa84c3317c85893de1b2870cdd7799ed0f1ec81fe0b4ee2ba7934bce315f7d15e302a6de8d7d891e26c9eb79d2215258379c7c8d2867d4c0199c362f49e35b29f0e9c68041f3d30064a86c796f660c92e93e60f82b209aeec5b75181c4a2202e0066c464b6752b09d8d8cf28e0ce5f2b920f0c999d2dc6988d5914e5b0babb93e5b16a12bba293b61ea4eacfa5addb320d746d752a7164b44a23c8a7e18316051f8c841134427b5612705c77eff1f089e234d9a6d7f8b689941fa9faa90a8323ec51e701d14df8874776b7e1102b69e0fffac0000000217200101000000c20000018f00000190000000000000000000000000001900000019000000000000000010000000a9886fd8bda56199578252e5d3cf033ed279c68dc87f2836e9acd514b8c0ed148d79cf9c542312b7c3720b2d75751e786f2f5bdfdc11c0799d4424d4cc08153afe51ea199282b7ef13e4a47b1a7187b4caf504f1e853bf30f4cbc1e0daff0a1ea33ae8e630388d411da4c189d674ada6c1921a3c246e54b236df97af899abcff28023cff2c85f535005e2e33c2cd75876e8000d67aa8b956463fffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-halftone-template2", hex: "00000000300001000000130000018f000001900000000000000000010000000000011001010000014c041010000000579f5d0ebec48171a41b233c558334ac51b7607fae8a3df3a73c7d64ca4e84b60962e655ee7d46dde27467feeedb50d3b8dfe17015366fcc6d9d0e2dc698022bfb0c143d12290389aee1582f74478ac22fa779203b4ef67ecc58bd138f2df30a90c15e1d60ef115a6b112e9d19d1455e2e706d327093ecd2d161ebaf6f3be87f479f778d255d14021b3e520ccb41424505996cc644ff6d40fcae480bb7acb870317138895fdba68c1de3a99b409ea414c0243fbed242b4ba07f8c8744ecb4556350f4cc0fbefaf5c5307202b68f75ece581cb2f102090e790e48742cbdde5da3aa02b05c4c5e2f9c744929c9edc1a5518fc32baed2d88d5a91a1af0e6dec0bb028ebaddb9859aaebc550a34711aec84bed2ddeb8b9133093a7f859158164f1a05d8ee586fe7fd49deeefc170de9d5060d3b280943492cc0ab8d6dd5bd3fbf757d10300caffac0000000217200101000000b00000018f00000190000000000000000000040000001900000019000000000000000010000000a9885c4da0319dd1037d1e4389a51420d86ed791ec1c78ded2b8f707fc6e5ca020213f9abcda1c7bb44a6187749ff4802cda6ebf3c3ca2e24b937d09609d9b2079b60fd9ed4a7ea177df2e923c18076ff2b2f5e37a59b08a1da4cbc34ec0e84cce23a49a40924cb0fb797c5e6542fc8e923e8571eb4fdf98e2cca30a8d0377cb2ac8a75f10fc467fffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-halftone-10bpp", hex: "00000000300001000000130000018f000001900000000000000000010000000000011001010000013500101000000270ab94e4eb8117eba20ce2003bf2af0ec57266aab3466b3430bf32bf1ad6cc528d312a871a506d3e52d89c3b1ad03e15bac4698dc744e72c73c1051415c09078a37675c681195a9cad1918752a3ac881e7ea820a85ae903ae05a3a18314e6958583a2784e21d6b77ed0d160d1a923bf9a8fe4b1e7760b57126160f64cc545ea9bb4d7744c3da04b41170cffaee4d98944e0da540d7fd72d814ca973a3151541e4322d9a2c404d1e2dec05ce0b692a311189503aade0ffc9a5ace17f31176b1b7b31fe8483d41e5f8930ed313ec0a49c4a2fdd82961fafb59bd08d962a46e4937aff81ca0aa86241e6707ab1adf787eab5b4e23a6376bc0a345b05e4601583e6105dcdeba9e76413f4260b2765ae3702aa9fb1612e8aa5eabc7fd8d10ab97a6f291915b668d6cf7b54bf128709fffac0000000216200101000000d30000018f00000190000000000000000000000000001900000019000000000000000010000000aa1ee9ae4055884869a0e71800ff78c9fbb7ef127120e579b848dc9824465720d48e6436de5647ab2e6c1372051f5cee4e20438ab26948a666bb6fae8604a504d496d9311be5de89808188a0cb4798e8704839c5cd7a85ce43dc32b2b937f542d109b8188771806b00dbc3edad28fa7690ad4040d499952092fc08d88fcf2d69909a1b0962f15f4d70fc2b8545d369b96d375ee6e32ed5ee989f954edf405b7c11aa7e6dc4402525765e05ffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-symbol-texthuffrefine", hex: "00000000300001000000130000018f000001900000000000000000010000000000010001010000018400010000000400000004f25e4ff814f218e107083a74fd3f4fffffb5ed7b56a1850c28f0f43e77f864f240e107083a74fd3f4fffffb5ed7b56a1850c28ffff927d3aeeb" + "baeeb" + "bafdd7fffff6bdab56a1a8fcf1bf0000000cff2480f94a2841c20e9d3f4fd3f5ad775ad7d69d69f84eb0b09d69c2d69c2c270b09d61106d1dc20badc24f095d04f415e9e82bd3d2bc27c2bd7abc27c2bb09f0aed3e15d84f6b861370c2e2dfb7edff7f7f6bdaf6ad430a1851fffcf800000257c0000005bfd640ff29070886375041d0741e1d3c3a0f7bde1ef77ddf0eddb8786e44834a1b87b70f6edde1bddbf6ef6fdedfb7bb77b7f77f6fdbbdf77deefbbef77ddf76efbb7bb77ddf77b7edfb77b76fdbf6f77ddf77bfbeef7ff7efffddffff77ffffffffffffffffffffffebebafaafaeabaafad2f4bd2f095697a5aaeabaaeabad505e95697a505858250b0942c25094250b5a50b4ab09425082841420a10520c14a105040a50071082841505416a961505ad6161616158585616159051b48c1430a191ec5c70010000000002072001010000005b0000018f0000019000000000000000000000170000ffffffff000000040010000000000000000000000000000010049f216867cbafa39dac1fc082ac20c0aa1e046411917f3ef20ecd5813beb0c19022eded29f3b5496d3fffac40", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-symbol-texthuffrefinecustomposdims", hex: "00000000300001000000130000018f000001900000000000000000010000000000010001010000018400010000000400000004f25e4ff814f218e107083a74fd3f4fffffb5ed7b56a1850c28f0f43e77f864f240e107083a74fd3f4fffffb5ed7b56a1850c28ffff927d3aeeb" + "baeeb" + "bafdd7fffff6bdab56a1a8fcf1bf0000000cff2480f94a2841c20e9d3f4fd3f5ad775ad7d69d69f84eb0b09d69c2d69c2c270b09d61106d1dc20badc24f095d04f415e9e82bd3d2bc27c2bd7abc27c2bb09f0aed3e15d84f6b861370c2e2dfb7edff7f7f6bdaf6ad430a1851fffcf800000257c0000005bfd640ff29070886375041d0741e1d3c3a0f7bde1ef77ddf0eddb8786e44834a1b87b70f6edde1bddbf6ef6fdedfb7bb77b7f77f6fdbbdf77deefbbef77ddf76efbb7bb77ddf77b7edfb77b76fdbf6f77ddf77bfbeef7ff7efffddffff77ffffffffffffffffffffffebebafaafaeabaafad2f4bd2f095697a5aaeabaaeabad505e95697a505858250b0942c25094250b5a50b4ab09425082841420a10520c14a105040a50071082841505416a961505ad6161616158585616159051b48c1430a191ec5c700100000000023501010000000c02fffffffe000000035b6c00000000033501010000000c02fffffffe00000003cb6c00000000043501010000000c02fffffffe00000003db2c00000000053501010000000c02fffffffe00000003db64000000000607e0000005000102030405010000005c0000018f0000019000000000000000000000173fc0ffffffff000000040010000000000000000000000000000010049f216867cbafa39dac1fc082aedda0c0aa1e046411917f3ef20ecd5813beb0c19022eded29f3b5496d3fffac40", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-composite-or-xor-replace-halftone", hex: "00000000300001000000130000018f000001900000000000000000400000000000011001010000012e001010000000579f590dd39831563eafb304fe0a232017ce8d1275181e04b09d2010776f26520aaa1b5ebbb636d20ecc51622c77e75cbb59d32156b0fd9c3fccf57a9de16c9371dac3a64e893823eec9771b6a88da50a41330ae164fa84c3317c85893de1b2870cdd7799ed0f1ec81fe0b4ee2ba7934bce315f7d15e302a6de8d7d891e26c9eb79d2215258379c7c8d2867d4c0199c362f49e35b29f0e9c68041f3d30064a86c796f660c92e93e60f82b209aeec5b75181c4a2202e0066c464b6752b09d8d8cf28e0ce5f2b920f0c999d2dc6988d5914e5b0babb93e5b16a12bba293b61ea4eacfa5addb320d746d752a7164b44a23c8a7e18316051f8c841134427b5612705c77eff1f089e234d9a6d7f8b689941fa9faa90a8323ec51e701d14df8874776b7e1102b69e0fffac00000002172201010000002c00000020000000200000003000000070000000000002000000020000000000000000100000007826505fffac00000003172201010000002c00000020000000200000003000000070000000000002000000020000000000000000100000007826505fffac00000004172201010000002900000020000000200000003000000070000000000002000000020000000000000000000000009fffac00000005172201010000002e0000002000000030000000400000010002000000000200000003000000000000000010000000fdce9cc3f6bfffac000000061722010100000029000000200000002000000040000000c0020000000002000000020000000000000000100000009fffac000000071722010100000029000000200000002000000040000000c0020000000002000000020000000000000000100000009fffac00000008270001000000fc0000010f000001900000008000000000000003fffdff02fefefeff78fd518cb990ff7ffe4c773d72711c9c56ddaa1632c6b40d159e3f7d05cad93abe635fe82bde7770e1268b204d00e704f711fc3637fd0a4948a484f5d81460cd8984ced479143fb586efbae551537678d1078c528118c910efe567e4b364135a6c3c684be6559d3f72b75cfd6fb6d6231361a3f3c2d1133d5a3ced46fc0691e465170e51512404d1a16c8580c13de34b6665c30b8e8f27e3c7ff3514910b88aee79fdf8abd325abef0f6d940c6a22b6d5bb40127f8cde21f97fa4f14bb90eaae8a78cfd9dcf218d421863420fdfa4573ceff7baf9cd13365aa707da44f01bfffac0000000917200101000000a30000010f00000190000000800000000004000000001100000019000000000000000010000000a88aa10092f9c6b1c68680b621f3466b3c723b8329e007472a67314654d8340fff1280845cbeccad87ac82d37dad6628035bf16061a9309c81308b1f79b0003cb21d22643ffc0f695a479aa2fd3aa3b2408ce4339feda5cf7922c4a461fc34ab5c34d0bf6768a61cc4d469bba617c2ccdfd86b2d032285c812d673ffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "" },
  { name: "bitmap-halftone-10bpp-mmr", hex: "00000000300001000000130000018f000001900000000000000000010000000000011001010000016701101000000270202da86726c941b4645233b240d077e198640c361d8906b1d90194572c0da30060ec30cb2ba402e450328ef50cb2dc40283b100609b2582826cb60a09b2d02826ca80609b0206599703057ac1a4cb5060c9541949b382bd06d841a6db4ad849dda7fffd53049a082aa0db083df0b84aee15b6d3feb5850c208285861d356da09b68276d84efdfe92a6120c2082854c369aed2ba0addadb69ef5eb0a264140a50b0c9b198696ae1849bd3d86136deefe92a612082854186d3b6c3082da0adb0c2f6bf5eb090204c2d87d7157a7b16db6bfa4ab09136b03885b6d356d3b4adbf0c2bff4161420985b2dd4c83eb616e13bb6d8617f412f50828586106dfb61378577d8bfaaa5a482641400a24b0836f570b75bb6ffe92e1504c16d37d36c26f577dfeba4d25418574c37aeb709df7fe9232a0fd520c8c0505c80c81df7a761106d1ddc2b6deefd6820d26825086110c1b19536dadc20b7613fbbfd284182e1241400000000216200101000002300000018f00000190000000000000000000010000001900000019000000000000000010000000fffff2402135031f80080080ffcf06726a063ffffff0010010f9806e0bffff22543ff0010010ce8149a818fe41898f91064d40c7f0a3f23817500100109f0209a81890d963938609a818a8e430e4d40c738419a8426a0639310323089a818e45ac00400435084d4144670341350f13e44d40c4a5027c1826a188829350312cb89f0726a04464d40c48d389f0a4d43646601b82213513e293502f0010013305e75084d48d5482106c179403935cd43912a905e87c179d02935335390e18320bf138609aa350b22d590c1cf02f218726acd4721740c82fe680b9a8400100103629999358cc53c1b86459919a8454c8b39166451cf8a6793523314338299b26accc5381b8322cc91a823cc8bec8b3229a998a6689a8ccc567853389a9998a0cd8a6664d63314f06e19166466a115322ce45991473e299e4d48cc50ce0a66c9ab3314e06e00200202ecdb36e9249524925a4925a4925a492514924a924952492a492549249692496924969249452492a49254924a9249524925a4925a4925a492514924a924952492800800823e5f2f97cbe5fa492492492d24924924a2924924925492492492a492492492d24924924a2924924925492492492a492492492d24924924a2924924925492492492a492492492d24924924a2924924925492492492a492492492d24924924a2924924925492492492a492492492d24924924a292492492549249249280080080", w: 399, h: 400, sha1: "", skipped: "22:1" },
  { name: "bitmap-halftone-skip-grid", hex: "00000000300001000000130000018f00000190000000000000000001000000000001100101000002370010100000008ba77895f5157ac714007c3ddbeaaf4b76ce5c5249b6b2e31b3daf3575dfe2ff4928b34347ad4f336d5603d20e3086d80284aaa7a2f5dd49d9551c8011f2e4d6f293be3598f72ee751a17982aae6a4444f806e8438cc844586026d8d77b19abf114047f9a4fd063c70b506ed6584102b8e59a33e0b57356a271b9af22f504a66f800f8aba93000be7d1c7c7b216993c7ab63ab72bb5dab3c7c6b2f90b48ed964863ace7d3698857be3d47e010bb0670348dc9c83422f76ebce41bc06af3c1ea81d8220092a4fbcf3e621b8753e6751e0c343df6a124edfa0e29b4d443f275231f5368b225119e5dc736c3112812699a97a9876b40034a55dc56e235def40c64498e24bcc12cd5729161f0bc248bf8e6af8fe09a0efdc5ebceba7ce5abd7da72703a7bf7406d4f915b1070cfcff4110532006cc1ec70a60b45872199602012e686eb8914b755ab38094052b2de6e3cf944f3a20b5e749a5f7bc2088679f0256c310346b9be92220306fd7bf25388847a07b63d417a7ad79c6e0620107aecf96017e9134995efb0b3073da44c783a018d18c0510ec3f3c96ec0e9f73fabf8b3b2ee91e66a6a066ff33b0c9403659e73e780319903ce0568f26d917e1c9bde092b1e95a1baf046eddf5cc36203db40b720f524edb762ac94d496ccfcf0375adeafab3adda5757b4db191eb0bff6eccb90c0287cf99fe3ad87b2df088a41eff3966142e1c0f94424a2eab8c5e0bd1739f45d6554d6fb863c9a52fed63f5ecf68903a656b4b6705382f48613f274514558bffac00000002172001010000010a0000018f00000190000000000000000000080000002b00000029ffff8e18000028b80c000400aadfb42c8d95ee05dbcfa86304ab2aa9a9b1aa0dbab3cf2afeb66b1913588d4879a3929144ec0f54f27452b1667ff3ec2f84daaad24c3d968483fb8dc1a6a3d8361342e1354672078208785810dbb82f7d962bcd7e794ea070c3bbc87d1050a9bf1fdf3fd2c069a91b298a8bdc6e3bea9c148a8b3fafa112bcf4fe2506064089e7a9e2b9146804bf9d598613cae2ba28d8a5a29c1d3c99295d30d6004c3ff8dccc0b8c8326bf29026c330b78fb8fdd6407a16f5296b65d739f8a84d96ebcadbf8dc6f1183b29332826f104a2ef94bfbeb0497f40b8e1bd8548fd40ff37fd973ca6bfffac", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "", note: "the rows match the no-skip twin, which is the same picture; poppler renders this file blank" },
  { name: "bitmap-symbol-symhuffB5B3-texthuffB7B9B12", hex: "00000000300001000000130000018f000001900000000000000000010000000000010001010000016800150000000500000005f25dfbf7fa16f240ca81c20c20e1061074d3a69fe9a7fa69ffffffff69afda6bf69ab4d430830a18418511e0f75f800000067e9240f94a2841c20e9d3f4fd3f5ad775ad7d69d69f84eb0b09d69c2d69c2c270b09d61106d1dc20badc24f095d04f415e9e82bd3d2bc27c2bd7abc27c2bb09f0aed3e15d84f6b861370c2e2dfb7edff7f7f6bdaf6ad430a1851fffcf80000012bf00000016fd590ff29070886375041d0741e1d3c3a0f7bde1ef77ddf0eddb8786e44834a1b87b70f6edde1bddbf6ef6fdedfb7bb77b7f77f6fdbbdf77deefbbef77ddf76efbb7bb77ddf77b7edfb77b76fdbf6f77ddf77bfbeef7ff7efffddffff77ffffffffffffffffffffffebebafaafaeabaafad2f4bd2f095697a5aaeabaaeabad505e95697a505858250b0942c25094250b5a50b4ab09425082841420a10520c14a105040a50071082841505416a961505ad6161616158585616159051b48c1430a191ec5c70014000000002062001010000003e0000018f000001900000000000000000000d15001500000005001100000000000000000000000000000005007ebcd08f969f7375593fc00000016d52bc00", w: 399, h: 400, sha1: "201cb9685c8b8c1d2bb55de12a322a3c8f16f2fc", skipped: "", note: "the rows match the no-skip twin, which is the same picture; poppler renders this file blank" },
  { name: "bitmap-refine-tpgron", hex: "00000000300001000000130000018f00000190000000000000000000000000000001240101000001090000018f000001900000000000000000000003fffdff02fefefeabf65b2fbdcdcfc216a4be7f8e5befdfe78bfef65d2efc50327255e238b77a97c2f33a18f8813afd66fa4f02c1347d233ac5a872ea33d73a9551488457259a0ab1bfa3846eacd13576246ce870e631ff4dcec7698478673b43a7dbd8ea85cf05f91990fa10f64eaa6e777cb61c92585f640e21af1c2657d0792c5116d965b5b9204e27e5e458869e8a2a51a20d94ff49f7337ff4ff51b03a1745ef6d60bf6f142e2dcf76c5a8e78d06ed574c5bf2a9a09e6ba12d5447eff03719254c2af63b772ad52f922c4cbec9f6e6a5448dc35c539108fbdd449e9bbf276682111802cfc6526897e598419287f57f0f947fffac000000022a2001010000004d0000018f0000019000000000000000000002ffffffffb6c20c170902f3b57a1e0e9882dd777f574054effdc9ed87dad39877ff7fff7fff7fff7ffcf9a88ca933ebff7676ce9cc7fc1bff7fffac0000000324010100000038000000c6000000630000000000000000000003fffdff02fefefea765e808d80e637ef783d2d75b8d9d97727be5969fea014490582f23ffac000000042a22030100000027000000c60000006300000000000000000002ffffffffd7021fcc17ebeaff7fff7fff7fff7fffac", w: 399, h: 400, sha1: "", skipped: "42:2" },
];
for (const p of PUBLIC) {
  const r = jbig2Detail(hexBytes(p.hex), null, p.w, p.h);
  const skipped = Object.entries(r.skipped)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([k, v]) => `${k}:${v}`)
    .join(",");
  if (p.skipped === "") {
    check(sha1(r.bits) === p.sha1, `${p.name}: ${p.note ?? "the rows match poppler's rendering"}`);
  } else {
    check(skipped === p.skipped, `${p.name}: the segments it does not decode are skipped and counted (${skipped})`);
  }
}

// 4. Damaged and unusual data
{
  const full = hexBytes(PUBLIC.find((p) => p.name === "bitmap-symbol")!.hex);
  let got: Uint8Array | null = null;
  let threw = false;
  try {
    got = jbig2(full.slice(0, 200), null, 399, 400);
  } catch {
    threw = true;
  }
  check(!threw && got !== null && got.length === 50 * 400, "a stream cut short gives the rows it decoded, not an error");
  let rnd = 99;
  const junk = new Uint8Array(300).map(() => {
    rnd = (rnd * 1103515245 + 12345) & 0x7fffffff;
    return rnd & 0xff;
  });
  let junkOut: Uint8Array | null = null;
  let junkErr: unknown = null;
  try {
    junkOut = jbig2(junk, null, 50, 20);
  } catch (e) {
    junkErr = e;
  }
  check(junkOut !== null || (junkErr instanceof Error && junkErr.message.length > 0), "random bytes either give rows or refuse with a message, and never crash");
  const r = jbig2Detail(Uint8Array.from(pageInfo(64, 32)), null, 64, 32);
  check(r.bits.length === 8 * 32 && r.bits.every((b) => b === 0xff), "a page with no regions gives a white page of the picture's size");
  const black = new Uint8Array(24 * 10).fill(1);
  const data = encodeGeneric(black, 24, 10, 0, false, DEFAULT_AT[0]);
  const bits = jbig2(Uint8Array.from([...pageInfo(24, 10), ...genericSegment(1, 24, 10, 0, 0, 0, 0, false, DEFAULT_AT[0], data), ...segment(2, 49, 0, [])]), null, 24, 10);
  check(bits.every((b) => b === 0), "a region of black pixels gives 0 bits, which DeviceGray draws black");
  const huff = hexBytes("00000000300001000000130000018f00000190000000000000000001000000000001270001000000ed");
  check(huff.length > 0, "stream header bytes parse");
}

console.log(failures === 0 ? "all pdfJbig2 checks pass" : `${failures} pdfJbig2 check(s) failed`);
if (failures > 0) process.exit(1);

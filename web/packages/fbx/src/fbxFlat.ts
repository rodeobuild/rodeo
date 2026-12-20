// fbx.wasm's flat records (rust/src/flat.rs, operation 2) made into read.ts's Node[]: the same records, keys in the
// same order and properties to the bit (numbers, bigints, texts, bytes, Float64Arrays and BigInt64Arrays, each typed
// array with its own buffer, as read.ts makes them). The module sends the names, properties and nesting as numbers,
// with each short text once, an ASCII file's as where it is in the file's text (flat.rs's header has the layout). A binary file's arrays come as where their bytes are,
// in the file or in what the module inflated, and are made here by a typed array's own conversion from a copy of
// those bytes, which gives what read.ts's element-by-element DataView reads give, far faster.

import type { Node } from "./read.ts";

/** Operation 2's answer: the bytes flat.rs lays out (six u32 lengths and whether texts are parts of the file's text, then the sections in order). */
export type FlatRecords = Uint8Array;

type Prop = Node["props"][number];

/** The texts as flat.rs writes them: UTF-8 (valid, its unpaired surrogates already U+FFFD). */
const textDecoder = new TextDecoder("utf-8");
/** Added to a span of the module's own text (flat.rs's IN_TEXT). */
const IN_TEXT = 2 ** 31;

/**
 * Up to this many numbers, an array is read number by number rather than copied and converted, once recordsOfFlat has
 * run WARM_CALLS times (`shortArray`). Warm, it saves the conversion's two extra arrays (a made-up 2 x 2 grid's rebuild
 * 3.99 to 3.19 us with the other changes); on a process's first calls the loop runs unoptimised and loses to the copy
 * (2026-12-18, fresh processes, median of 7: made-up 200 models 4.73 ms against 4.30 copied, 8 MB picture and 1,000
 * zlib models 28.6 against 26.3; read.ts 6.0 and 36.1).
 */
const SHORT_ARRAY = 64;
const WARM_CALLS = 16;
let flatCalls = 0;
/** SHORT_ARRAY once warm, else 0 (every array copied): set by each recordsOfFlat. */
let shortArray = 0;
/** A section of `flat` as an array of `w`-byte numbers: a view where it starts on a multiple of `w`, else a copy (each typed array's own conversion). */
function section<T>(flat: Uint8Array, at: number, n: number, w: number, make: (b: ArrayBuffer, o: number, n: number) => T): T {
  const o = flat.byteOffset + at;
  if (o % w === 0) return make(flat.buffer as ArrayBuffer, o, n);
  return make(flat.slice(at, at + w * n).buffer as ArrayBuffer, 0, n);
}
const U32 = (b: ArrayBuffer, o: number, n: number): Uint32Array => new Uint32Array(b, o, n);
const F64 = (b: ArrayBuffer, o: number, n: number): Float64Array => new Float64Array(b, o, n);

/**
 * The reading's state, kept here between calls rather than in closures made per call (a file of a dozen records spent
 * as long making those closures as reading its records). recordsOfFlat sets it, reads, and lets go of the arrays.
 */
const EMPTY_U8 = new Uint8Array(0);
const EMPTY_DV = new DataView(new ArrayBuffer(0));
let rBytes: Uint8Array = EMPTY_U8;
let rB: Uint8Array = EMPTY_U8;
let rInB: DataView = EMPTY_DV;
let rInFile: DataView = EMPTY_DV;
let rU: Uint32Array = new Uint32Array(0);
let rK: Uint8Array = EMPTY_U8;
let rF: Float64Array = new Float64Array(0);
let rTexts: string[] = [];
let ui = 0;
let ki = 0;
let fi = 0;

/** a copy of the next n bytes of an array, from the file or from the module's bytes, as `u` says */
function copyNext(n: number): ArrayBuffer {
  const from = rU[ui++] ? rB : rBytes;
  const at = rU[ui++]!;
  return from.slice(at, at + n).buffer as ArrayBuffer;
}

/** where the next array's bytes are, as `u` says: their view (the module's bytes or the file) */
function viewNext(): DataView {
  return rU[ui++] ? rInB : rInFile;
}

function readNode(): Node {
  const u = rU;
  const name = rTexts[u[ui++]!]!;
  const count = u[ui++]!;
  const props: Prop[] = [];
  for (let p = 0; p < count; p++) {
    switch (rK[ki++]) {
      case 0:
        props.push(rF[fi++]!);
        break;
      case 1: {
        const dv = viewNext();
        props.push(dv.getBigInt64(u[ui++]!, true));
        break;
      }
      case 2:
        props.push(BigInt(rTexts[u[ui++]!]!));
        break;
      case 3:
        props.push(rTexts[u[ui++]!]!);
        break;
      case 4: {
        const n = u[ui++]!;
        props.push(rF.slice(fi, fi + n));
        fi += n;
        break;
      }
      case 5: {
        const n = u[ui++]!;
        const at = u[ui++]!;
        props.push(rBytes.slice(at, at + n));
        break;
      }
      // a short array is read number by number into its one array (as read.ts reads it, the same values), which costs
      // less than a copy and a conversion's two arrays
      case 6: {
        const n = u[ui++]!;
        if (n > shortArray) props.push(new Float64Array(copyNext(8 * n)));
        else {
          const dv = viewNext();
          const at = u[ui++]!;
          const a = new Float64Array(n);
          for (let i = 0; i < n; i++) a[i] = dv.getFloat64(at + 8 * i, true);
          props.push(a);
        }
        break;
      }
      case 7: {
        const n = u[ui++]!;
        if (n > shortArray) props.push(new Float64Array(new Float32Array(copyNext(4 * n))));
        else {
          const dv = viewNext();
          const at = u[ui++]!;
          const a = new Float64Array(n);
          for (let i = 0; i < n; i++) a[i] = dv.getFloat32(at + 4 * i, true);
          props.push(a);
        }
        break;
      }
      case 8: {
        const n = u[ui++]!;
        if (n > shortArray) props.push(new Float64Array(new Int32Array(copyNext(4 * n))));
        else {
          const dv = viewNext();
          const at = u[ui++]!;
          const a = new Float64Array(n);
          for (let i = 0; i < n; i++) a[i] = dv.getInt32(at + 4 * i, true);
          props.push(a);
        }
        break;
      }
      case 9: {
        const n = u[ui++]!;
        props.push(new BigInt64Array(copyNext(8 * n)));
        break;
      }
      default: {
        const n = u[ui++]!;
        props.push(new Uint8Array(copyNext(n)));
      }
    }
  }
  const kids = u[ui++]!;
  const children: Node[] = [];
  for (let c = 0; c < kids; c++) children.push(readNode());
  return { name, props, children };
}

/** The records operation 2 sent for `bytes`, as read.ts's fbxRecords gives them. */
export function recordsOfFlat(flat: FlatRecords, bytes: Uint8Array): Node[] {
  const head = new DataView(flat.buffer, flat.byteOffset, flat.byteLength);
  const nTexts = head.getUint32(0, true);
  const textBytes = head.getUint32(4, true);
  const kLen = head.getUint32(8, true);
  const uLen = head.getUint32(12, true);
  const fLen = head.getUint32(16, true);
  const bLen = head.getUint32(20, true);
  const fromFile = head.getUint32(24, true) === 1;
  let at = 28;
  // (the sections are only read here: views of the answer where they are aligned, else copies)
  const spans = section(flat, at, 2 * nTexts, 4, U32);
  at += 8 * nTexts;
  const text = textDecoder.decode(flat.subarray(at, (at += textBytes)));
  // an ASCII file's texts are parts of its own text, as read.ts decodes it (a byte order mark dropped, U+FFFD for
  // bytes that aren't UTF-8), sent as where they are
  const fileText = fromFile ? textDecoder.decode(bytes) : "";
  rK = flat.subarray(at, (at += kLen));
  rU = section(flat, at, uLen, 4, U32);
  at += 4 * uLen;
  rF = section(flat, at, fLen, 8, F64);
  at += 8 * fLen;
  rB = flat.subarray(at, at + bLen);
  const texts: string[] = new Array(nTexts);
  for (let i = 0; i < nTexts; i++) {
    const from = spans[2 * i]!;
    const to = spans[2 * i + 1]!;
    // a span from 2^31 on is in the module's own text
    texts[i] = from < IN_TEXT ? fileText.slice(from, to) : text.slice(from - IN_TEXT, to - IN_TEXT);
  }
  rTexts = texts;
  rBytes = bytes;
  rInB = new DataView(rB.buffer, rB.byteOffset, rB.byteLength);
  rInFile = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  ui = ki = fi = 0;
  shortArray = flatCalls < WARM_CALLS ? (flatCalls++, 0) : SHORT_ARRAY;
  try {
    const top: Node[] = [];
    const n = rU[ui++]!;
    for (let i = 0; i < n; i++) top.push(readNode());
    return top;
  } finally {
    // nothing of this answer or file is held past the call
    rBytes = rB = rK = EMPTY_U8;
    rInB = rInFile = EMPTY_DV;
    rU = new Uint32Array(0);
    rF = new Float64Array(0);
    rTexts = [];
  }
}

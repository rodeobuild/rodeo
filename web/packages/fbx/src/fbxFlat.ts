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
  // each numeric section is copied where it needs an aligned buffer (one typed array's own conversion each)
  let at = 28;
  const spans = new Uint32Array(flat.slice(at, (at += 8 * nTexts)).buffer as ArrayBuffer);
  const text = textDecoder.decode(flat.subarray(at, (at += textBytes)));
  // an ASCII file's texts are parts of its own text, as read.ts decodes it (a byte order mark dropped, U+FFFD for
  // bytes that aren't UTF-8), sent as where they are
  const fileText = fromFile ? textDecoder.decode(bytes) : "";
  const k = flat.subarray(at, (at += kLen));
  const u = new Uint32Array(flat.slice(at, (at += 4 * uLen)).buffer as ArrayBuffer);
  const f = new Float64Array(flat.slice(at, (at += 8 * fLen)).buffer as ArrayBuffer);
  const b = flat.subarray(at, at + bLen);
  const texts: string[] = new Array(nTexts);
  for (let i = 0; i < nTexts; i++) {
    const from = spans[2 * i]!;
    const to = spans[2 * i + 1]!;
    // a span from 2^31 on is in the module's own text
    texts[i] = from < IN_TEXT ? fileText.slice(from, to) : text.slice(from - IN_TEXT, to - IN_TEXT);
  }
  const inB = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const inFile = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let ui = 0;
  let ki = 0;
  let fi = 0;
  /** a copy of the next n bytes of an array, from the file or from the module's bytes, as `u` says */
  const copy = (n: number): ArrayBuffer => {
    const from = u[ui++] ? b : bytes;
    const at = u[ui++]!;
    return from.slice(at, at + n).buffer as ArrayBuffer;
  };
  const node = (): Node => {
    const name = texts[u[ui++]!]!;
    const count = u[ui++]!;
    const props: Prop[] = [];
    for (let p = 0; p < count; p++) {
      switch (k[ki++]) {
        case 0:
          props.push(f[fi++]!);
          break;
        case 1: {
          const dv = u[ui++] ? inB : inFile;
          props.push(dv.getBigInt64(u[ui++]!, true));
          break;
        }
        case 2:
          props.push(BigInt(texts[u[ui++]!]!));
          break;
        case 3:
          props.push(texts[u[ui++]!]!);
          break;
        case 4: {
          const n = u[ui++]!;
          props.push(f.slice(fi, fi + n));
          fi += n;
          break;
        }
        case 5: {
          const n = u[ui++]!;
          const at = u[ui++]!;
          props.push(bytes.slice(at, at + n));
          break;
        }
        case 6: {
          const n = u[ui++]!;
          props.push(new Float64Array(copy(8 * n)));
          break;
        }
        case 7: {
          const n = u[ui++]!;
          props.push(new Float64Array(new Float32Array(copy(4 * n))));
          break;
        }
        case 8: {
          const n = u[ui++]!;
          props.push(new Float64Array(new Int32Array(copy(4 * n))));
          break;
        }
        case 9: {
          const n = u[ui++]!;
          props.push(new BigInt64Array(copy(8 * n)));
          break;
        }
        default: {
          const n = u[ui++]!;
          props.push(new Uint8Array(copy(n)));
        }
      }
    }
    const kids = u[ui++]!;
    const children: Node[] = [];
    for (let c = 0; c < kids; c++) children.push(node());
    return { name, props, children };
  };
  const top: Node[] = [];
  const n = u[ui++]!;
  for (let i = 0; i < n; i++) top.push(node());
  return top;
}

// The made-up JT files the readJtFile checks build: a header, a table of contents and segments of every kind the reader
// tells apart (plain, zlib, XZ with stored or coded LZMA2 chunks, compressed by algorithm 1, unknown compression, unknown
// types), elements of named and unnamed types, an LSG with its property table, versions 8 to 10.5. Pure data (no checks
// run here): jtFileWasm.check.ts compares them and jtFileRoute.check.ts times them. The LZMA2 coded chunks come from
// the xz command, when there is one (Homebrew's or the system's); without it every XZ segment is stored chunks.

import { execFileSync } from "node:child_process";
import { deflateSync } from "node:zlib";

/** A seeded generator, so a failing file can be made again. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s / 2 ** 32;
  };
}

/** A little-endian byte builder. */
export class Out {
  private buf = new Uint8Array(1024);
  length = 0;
  private room(n: number): void {
    if (this.length + n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.length + n));
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
  u8(v: number): this {
    this.room(1);
    this.buf[this.length++] = v & 0xff;
    return this;
  }
  i16(v: number): this {
    return this.u8(v).u8(v >> 8);
  }
  i32(v: number): this {
    for (let i = 0; i < 4; i++) this.u8(v >> (8 * i));
    return this;
  }
  u64(v: number): this {
    this.i32(v >>> 0);
    return this.i32(Math.floor(v / 2 ** 32));
  }
  raw(b: ArrayLike<number>): this {
    this.room(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
    return this;
  }
  array(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/** The 16 bytes of a GUID written as the reference writes its text (read.ts's guidText, backwards). */
export function guidBytes(text: string): number[] {
  const hex = text.replace(/-/g, "");
  const b = Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(2 * i, 2 * i + 2), 16));
  return [b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], ...b.slice(8)];
}

/** Element type ids: named ones (the LSG's nodes and attributes, a shape LOD, a property atom) and two no table names. */
export const TYPE_IDS = [
  "10dd101b-2ac8-11d1-9b6b-0080c7bb5997",
  "10dd102a-2ac8-11d1-9b6b-0080c7bb5997",
  "ce357244-38fb-11d1-a506-006097bdc6e1",
  "10dd1077-2ac8-11d1-9b6b-0080c7bb5997",
  "10dd1030-2ac8-11d1-9b6b-0080c7bb5997",
  "10dd1083-2ac8-11d1-9b6b-0080c7bb5997",
  "10dd106e-2ac8-11d1-9b6b-0080c7bb5997",
  "10dd10ab-2ac8-11d1-9b6b-0080c7bb5997",
  "e0b05be5-fbbd-11d1-a3a7-00aa00d10954",
  "01234567-89ab-cdef-0123-456789abcdef",
  "ffffffff-0000-1111-2222-333344445555",
];

/** XZ around LZMA2: coded by the xz command when it runs, else stored chunks of at most 64 KB. */
let xzWorks: boolean | null = null;
export function xzOf(data: Uint8Array, stored = false): Uint8Array {
  if (!stored && xzWorks !== false) {
    try {
      // raw LZMA2 chunks, put in the container below (xz's own block header carries sizes, which read.ts does not take)
      const out = execFileSync("xz", ["--format=raw", "--lzma2=preset=1", "-c"], { input: data, maxBuffer: 1 << 30 });
      xzWorks = true;
      return xzContainer(new Uint8Array(out.buffer, out.byteOffset, out.byteLength));
    } catch {
      xzWorks = false;
    }
  }
  const o = new Out();
  for (let at = 0, first = true; at < data.length; first = false) {
    const n = Math.min(65536, data.length - at);
    o.u8(first ? 1 : 2).u8((n - 1) >> 8).u8(n - 1);
    o.raw(data.subarray(at, at + n));
    at += n;
  }
  o.u8(0);
  return xzContainer(o.array());
}

/** LZMA2 chunks in an XZ container: the stream header, a 12-byte block header (its size, no flags, the LZMA2 filter). */
function xzContainer(chunks: Uint8Array): Uint8Array {
  return new Out().raw([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00, 0, 0, 0, 0, 0, 0]).raw([2, 0, 0x21, 1, 0, 0, 0, 0, 0, 0, 0, 0]).raw(chunks).array();
}

export interface MadeUp {
  /** 8, 9 or 10 */
  major: number;
  minor: number;
  /** segments besides the LSG */
  segments: number;
  /** elements in each */
  elements: number;
  /** bytes of data in each element, at most */
  dataBytes: number;
  /** how each data segment is kept: "none", "zlib", "lzma", "stored" (XZ of stored chunks), "algo1", "mixed" */
  compression: "none" | "zlib" | "lzma" | "stored" | "algo1" | "mixed";
  /** nodes in the LSG's property table */
  propertyNodes: number;
  seed: number;
}

/** A made-up JT file as `m` describes it. */
export function madeUpJt(m: MadeUp): Uint8Array {
  const r = rng(m.seed);
  const int = (n: number): number => Math.floor(r() * n);
  const hasId = m.major > 8;
  // a segment's id: its number in the first two bytes, so no two segments share one
  const guidN = (n: number): number[] => Array.from({ length: 16 }, (_, i) => (i === 0 ? n & 0xff : i === 1 ? (n >> 8) & 0xff : (i * 7 + m.seed) & 0xff));
  let objectId = 1;
  const elementsOf = (count: number): Out => {
    const o = new Out();
    for (let k = 0; k < count; k++) {
      // bytes of a small alphabet, so zlib and LZMA2 code them rather than store them
      const data = Array.from({ length: int(m.dataBytes + 1) }, () => (r() < 0.9 ? int(8) : int(256)));
      o.i32(16 + 1 + (hasId ? 4 : 0) + data.length);
      o.raw(guidBytes(TYPE_IDS[int(TYPE_IDS.length)]));
      o.u8(int(4));
      if (hasId) o.i32(r() < 0.05 ? objectId - 1 : objectId++);
      o.raw(data);
    }
    return o;
  };
  const marker = (o: Out): Out => o.i32(16).raw(new Array(16).fill(0));
  const lsgId = guidN(999);
  const segs: { id: number[]; type: number; body: Uint8Array; compressed: string }[] = [];
  // the LSG: its graph's elements, a marker, its atoms, a marker (JT 10.5 and up has only the one), the property table
  {
    const o = elementsOf(Math.max(1, m.elements >> 1));
    marker(o);
    if (!(m.major >= 10 && m.minor >= 5)) {
      o.raw(elementsOf(Math.max(1, m.elements >> 2)).array());
      marker(o);
    }
    o.i16(1).i32(m.propertyNodes);
    for (let n = 0; n < m.propertyNodes; n++) {
      o.i32(r() < 0.03 ? 1 : n + 1);
      for (let k = int(4); k > 0; k--) o.i32(1 + int(50)).i32(int(1000) - 500);
      o.i32(0);
    }
    segs.push({ id: lsgId, type: 1, body: o.array(), compressed: m.compression === "mixed" ? "zlib" : m.compression });
  }
  const kinds = ["none", "zlib", "lzma", "stored", "algo1"];
  for (let s = 0; s < m.segments; s++) {
    const o = elementsOf(m.elements);
    marker(o);
    const compressed = m.compression === "mixed" ? kinds[int(kinds.length)] : m.compression;
    // a type that may be compressed (4: shape LOD) or not (6, 7)
    const type = compressed === "none" ? (r() < 0.5 ? 6 : 7) : 4;
    segs.push({ id: guidN(s), type, body: o.array(), compressed });
  }
  if (m.seed % 3 === 0) segs.push({ id: guidN(5000), type: 31, body: new Uint8Array(8), compressed: "none" });
  // the file: header, segments, table of contents
  const file = new Out();
  const text = `Version ${m.major}.${m.minor} JT made-up file`;
  for (let i = 0; i < 80; i++) file.u8(i < text.length ? text.charCodeAt(i) : 0x20);
  file.u8(0).i32(0);
  const tocAt = file.length;
  if (m.major >= 10) file.u64(0);
  else file.i32(0);
  file.raw(lsgId);
  const toc: { id: number[]; offset: number; length: number; type: number }[] = [];
  for (const seg of segs) {
    const start = file.length;
    let data: Uint8Array = seg.body;
    let head: number[] = [];
    const compressible = seg.type === 1 || seg.type === 4;
    if (compressible) {
      if (seg.compressed === "zlib") data = deflateSync(seg.body);
      else if (seg.compressed === "lzma" || seg.compressed === "stored") data = xzOf(seg.body, seg.compressed === "stored");
      const [flag, algo] = seg.compressed === "zlib" ? [2, 2] : seg.compressed === "lzma" || seg.compressed === "stored" ? [3, 3] : [0, 1];
      const h = new Out().i32(flag).i32(data.length + 1).u8(algo);
      head = Array.from(h.array());
    }
    const length = 24 + head.length + data.length;
    file.raw(seg.id).i32(seg.type).i32(length).raw(head).raw(data);
    toc.push({ id: seg.id, offset: start, length, type: seg.type });
  }
  const tocOffset = file.length;
  file.i32(toc.length);
  for (const e of toc) {
    file.raw(e.id);
    if (m.major >= 10) file.u64(e.offset);
    else file.i32(e.offset);
    file.i32(e.length).i32(e.type << 24);
  }
  const out = file.array();
  const dv = new DataView(out.buffer);
  if (m.major >= 10) {
    dv.setUint32(tocAt, tocOffset, true);
    dv.setUint32(tocAt + 4, 0, true);
  } else dv.setUint32(tocAt, tocOffset, true);
  return out;
}

/** The same file cut short, or with bytes changed (half the time in the header and the table of contents). */
export function damaged(file: Uint8Array, r: () => number): Uint8Array {
  if (r() < 0.25) return file.slice(0, Math.floor(r() * file.length));
  const out = file.slice();
  const flips = 1 + Math.floor(r() * 8);
  for (let f = 0; f < flips; f++) {
    const near = r();
    const i = near < 0.3 ? Math.floor(r() * Math.min(110, out.length)) : near < 0.6 ? out.length - 1 - Math.floor(r() * Math.min(400, out.length)) : Math.floor(r() * out.length);
    out[i] = Math.floor(r() * 256);
  }
  return out;
}

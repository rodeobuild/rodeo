// The navisworks test fixtures: the writer for the grammar the reader takes, and the file builders the checks use to
// make files in memory (a logical hierarchy, fragments with each pose kind, a geometry segment with its TOC, a whole
// file with its directory). Shared by navisworks.check.ts (TypeScript) and navisworksWasm.check.ts (the module).

import { deflate } from "@rodeo.build/codecs";

// ---------------------------------------------------------------------------------------------------------------
// A writer for the grammar the reader takes: little-endian words, doubles and i64s aligned to 8 from the stream
// start, zero-padded strings, and object pointers that take the next id.
// ---------------------------------------------------------------------------------------------------------------

export class W {
  readonly bytes: number[] = [];
  /** the next object id (the reader's Next) */
  next = 100;
  private readonly view = new DataView(new ArrayBuffer(8));

  get pos(): number {
    return this.bytes.length;
  }

  i32(v: number): this {
    this.view.setInt32(0, v, true);
    for (let i = 0; i < 4; i++) this.bytes.push(this.view.getUint8(i));
    return this;
  }

  f32(v: number): this {
    this.view.setFloat32(0, v, true);
    for (let i = 0; i < 4; i++) this.bytes.push(this.view.getUint8(i));
    return this;
  }

  private align8(): void {
    if (this.pos % 8 === 4) this.i32(0);
  }

  f64(v: number): this {
    this.align8();
    this.view.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) this.bytes.push(this.view.getUint8(i));
    return this;
  }

  str(s: string | null): this {
    if (s === null) return this.i32(-1);
    const b = new TextEncoder().encode(s);
    this.i32(b.length);
    for (const x of b) this.bytes.push(x);
    while (this.pos % 4 !== 0) this.bytes.push(0);
    return this;
  }

  pad(alignment: number): this {
    while (this.pos % alignment !== 0) this.bytes.push(0);
    return this;
  }

  /** One raw byte, as a token. */
  push(b: number): this {
    this.bytes.push(b & 0xff);
    return this;
  }

  bytesOf(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }

  /** A new object: its id lead and class, then the caller writes its body. */
  open(cls: number): this {
    this.i32(this.next);
    this.i32(cls);
    this.next++;
    return this;
  }

  /** A pointer to a new object of class `cls` whose body the caller writes right after. */
  ptr(cls: number): this {
    return this.open(cls);
  }

  nullPtr(): this {
    return this.i32(0);
  }
}

/** A username object (class 52) with display and internal names. */
export function username(w: W, display: string, internal: string): void {
  w.ptr(52).str(display).str(internal);
}

// A leaf or group in the test tree: its name, class, attribute transforms and property tabs.
export interface TNode {
  cls: 22 | 53;
  name: string;
  tabs?: { name: string; props: { key: string; type: number; value: number | string }[] }[];
  children?: TNode[];
}

export function writeNode(w: W, n: TNode): void {
  w.str(n.name);
  username(w, n.name, `Internal ${n.name}`);
  w.i32(0); // flags
  w.i32(0); // X
  const tabs = n.tabs ?? [];
  w.i32(tabs.length);
  for (const t of tabs) {
    w.ptr(86).str(t.name);
    username(w, t.name, `tab ${t.name}`);
    w.i32(0).i32(t.props.length);
    for (const p of t.props) {
      username(w, p.key, `key ${p.key}`);
      w.i32(p.type);
      if (p.type === 1) w.f64(p.value as number);
      else if (p.type === 2) w.i32(p.value as number);
      else if (p.type === 4) w.str(p.value as string);
    }
  }
  if (n.cls === 53) {
    const kids = n.children ?? [];
    w.i32(kids.length);
    for (const k of kids) {
      w.ptr(k.cls);
      writeNode(w, k);
    }
  }
}

/** The hierarchy stream: no partition props (k = 0), the implicit root, the top nodes, and the tail 1. */
export function hierarchyStream(top: TNode[]): Uint8Array {
  const w = new W();
  w.i32(0); // k = 0 partition property streams
  w.i32(w.next); // the implicit root takes id 100
  w.next++;
  w.i32(top.length);
  for (const n of top) {
    w.ptr(n.cls);
    writeNode(w, n);
  }
  w.i32(1);
  w.pad(8);
  return w.bytesOf();
}

/** A pose written as one of the four kinds: null, 14 (translation), 15 (quaternion), or 17 (basis rows). */
export type TPose =
  | { kind: "null" }
  | { kind: 14; t: number[] }
  | { kind: 15; t: number[]; q: number[] }
  | { kind: 16; t: number[]; q: number[]; s: number }
  | { kind: 17; rows: number[][]; t: number[] };

export interface TFrag {
  seq: number;
  record: number;
  primitives: number;
  pose: TPose;
  colour: number[];
  /** the geometry box and centre (the record's own positions' box and its offset) */
  centre: number[];
}

export function fragmentStream(frags: TFrag[]): Uint8Array {
  const w = new W();
  w.i32(frags.length);
  for (const f of frags) {
    w.ptr(13);
    w.f64(0).i32(f.primitives).i32(0).i32(0).i32(f.seq);
    const p = f.pose;
    if (p.kind === "null") w.nullPtr();
    else if (p.kind === 14) {
      w.ptr(14);
      for (const v of p.t) w.f64(v);
    } else if (p.kind === 15 || p.kind === 16) {
      w.ptr(p.kind);
      for (const v of p.t) w.f64(v);
      for (const v of p.q) w.f64(v);
      if (p.kind === 16) w.f64(p.s);
    } else {
      w.ptr(17);
      for (const row of p.rows) {
        for (const v of row) w.f32(v);
        w.f32(0);
      }
      w.f32(1);
      for (const v of p.t) w.f64(v);
    }
    // Appearance: flags 0, then the class-54 material (diffuse is floats 3-5, transparency float 13).
    w.ptr(55).i32(0);
    w.ptr(54);
    const v = [0.1, 0.1, 0.1, f.colour[0], f.colour[1], f.colour[2], 0, 0, 0, 0, 0, 0, 0, 0];
    for (const x of v) w.f32(x);
    // Geometry: the box (6 f32), the centre (3 f64), f32, key, record (1-based).
    w.ptr(93);
    for (let i = 0; i < 6; i++) w.f32(0);
    for (const c of f.centre) w.f64(c);
    w.f32(0).i32(0).i32(f.record);
  }
  w.pad(8);
  return w.bytesOf();
}

/** A geometry record for a class 94 strip (with normals), 95 polyline or 96 point, per docs/format-notes.md §2.6. */
export function recordBytes(o: {
  cls: number;
  positions: number[][];
  lengths?: number[];
  bits?: number;
  corners?: { s: number; tokens: number[] } | null;
  p1?: number;
  pointFlag?: number;
  /** the normal palette's value width B: 16 in an .nwc, 8 in an .nwd */
  normalBits?: number;
}): Uint8Array {
  const w = new W();
  const p1 = o.p1 ?? o.positions.length;
  w.i32(100).i32(o.cls).i32(101).i32(60).i32(p1).i32(3 * o.positions.length);
  for (const p of o.positions) for (const v of p) w.f32(v);
  w.i32(0); // no UV slot
  if (o.cls === 94) {
    // Normals: a palette of p1 zero vectors at B = 16 (the packed zeros) and identity map.
    w.i32(102).i32(100).i32(-p1).i32(p1);
    const words = Math.ceil((3 * p1 * (o.normalBits ?? 16)) / 32);
    for (let i = 0; i < words; i++) w.i32(0);
  } else {
    w.i32(0);
  }
  w.i32(0); // no colour slot
  if (o.cls === 96) {
    w.i32(o.pointFlag ?? 0).pad(8);
    return w.bytesOf();
  }
  const lengths = o.lengths ?? [];
  const count = lengths.length;
  const bits = o.bits ?? 4;
  w.i32(count).i32(bits).i32(count);
  // PACKED(count, bits): the lengths most significant bit first, in little-endian words.
  const packedWords = Math.ceil((count * bits) / 32);
  const packed = new Array<number>(packedWords).fill(0);
  let bit = 0;
  for (const len of lengths) {
    for (let t = bits - 1; t >= 0; t--) {
      if ((len >> t) & 1) {
        const j = bit;
        packed[j >>> 5] |= 1 << (31 - (j & 31));
      }
      bit++;
    }
  }
  for (const word of packed) w.i32(word);
  if (o.cls === 94) {
    const c = o.corners ?? { s: 0, tokens: [] };
    w.i32(c.s);
    if (c.s > 0) {
      for (const t of c.tokens) w.push(t);
      w.pad(4);
    }
  }
  w.pad(8);
  return w.bytesOf();
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The geometry segment (4-byte prefix, one chunk stream, the TOC stream last), as the directory describes it. */
export function geometrySegment(records: Uint8Array[]): { seg: Uint8Array; b: number } {
  const block = concat(records);
  const chunk = deflate(block);
  const w = new W();
  w.i32(records.length).i32(1).i32(chunk.length);
  for (const r of records) w.i32(r.length);
  w.pad(8);
  const toc = deflate(w.bytesOf());
  return { seg: concat([new Uint8Array([0, 0, 1, 0]), chunk, toc]), b: toc.length };
}

export const LINE_NW = (lichunk: string): string => `#LcUStream-V1.1 binary double release C ${lichunk}\n`;
export const LINE_NW1 = "#LcUStream-V1.1 binary double release utf8 navisworks:448 lizlib\n";
export const te = (s: string): Uint8Array => new TextEncoder().encode(s);

/**
 * A whole file: section 0 (its header, a partition header stream naming the loader when `loader` is given, then the
 * segments), section 1 (its header, seven zeros, the DbCache directory). Entries name each segment by its offset.
 */
export function buildFile(segments: { name: string; data: Uint8Array; kind: "zlib" | "geometry"; b?: number }[], loader: string | null): Uint8Array {
  const head = te(LINE_NW("lichunk-008"));
  const part = deflate(te(loader ? `partition\u0000${loader}` : "partition"));
  const parts: Uint8Array[] = [head, part];
  let at = head.length + part.length;
  const entries: { name: string; offset: number; length: number; a: number; b: number }[] = [];
  for (const s of segments) {
    const bytes = s.kind === "zlib" ? deflate(s.data) : s.data;
    entries.push({
      name: s.name,
      offset: at,
      length: bytes.length,
      a: s.kind === "zlib" ? 0 : 4,
      b: s.kind === "zlib" ? 0 : (s.b ?? 0),
    });
    parts.push(bytes);
    at += bytes.length;
  }
  const sec1 = te(LINE_NW1);
  parts.push(sec1, new Uint8Array(7));
  at += sec1.length + 7;
  // The directory: [int32 -1][int32 n] then each entry: name, flags, PAD8, offset, length, a, b.
  const d = new W();
  d.i32(-1).i32(entries.length);
  for (const e of entries) {
    d.str(e.name);
    d.i32(1);
    if (d.pos % 8 === 4) d.i32(0);
    d.bytes.push(...i64(e.offset), ...i64(e.length));
    d.i32(e.a).i32(e.b);
  }
  parts.push(deflate(d.bytesOf()));
  return concat(parts);
}

export function i64(v: number): number[] {
  const out: number[] = [];
  let x = BigInt(v);
  for (let i = 0; i < 8; i++) {
    out.push(Number(x & 0xffn));
    x >>= 8n;
  }
  return out;
}

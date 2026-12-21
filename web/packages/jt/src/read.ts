// JT (.jt), Siemens' 3D visualisation format, the reading side (no DOM). parseJt reads a file's header and table
// of contents, its data segments (inflating the zlib ones and decoding the XZ/LZMA2 ones with lzma.ts; one that does
// not decode is counted as skipped), and the elements of each. The logical scene graph (LSG) of JT 8 and 9 files becomes the model's
// tree: its groups, instances and parts, with the names its property tables give, the transforms and the diffuse
// colours its attributes give. A part's shape is read from its Tri-Strip Set Shape LOD when that is JT 8's
// vertex-based form with unquantised vertices; the other shape forms (quantised vertices, JT 9 and 10's
// topologically compressed meshes, the Huffman and arithmetic codecs) are counted in `skipped`.
//
// The file layout follows JT File Format Reference rev B (Siemens, 2015, JT 10.0; web/docs/formats/jt.md has the
// sections) and the byte offsets were checked against the public JT 8.1, 9.5 and 10.3 files named in the ledger.
// The element and node readers for JT 8 and 9 follow the MIT-licensed JTReader by svr2kos2 (credit and licence in
// web/public/licences/jtreader-svr2kos2.txt); its code was read for the byte order of each field, not copied.
// The zlib streams are inflated with Rodeo's own inflate (@rodeo.build/codecs, flate.ts), which takes a whole zlib stream.

import { inflate } from "@rodeo.build/codecs";
import { decodeXz } from "./lzma.ts";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { readVec, type JtPredictor } from "./jtCodecs.ts";
import { readTopoMesh } from "./jtTopoMesh.ts";
import { flatFaces, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The segment types whose data may be compressed (Table 6 of the reference). */
const COMPRESSIBLE = new Set([1, 2, 3, 4, 17, 18, 20, 24, 30]);
const MAX_DEPTH = 256;

/** Object type ids (GUIDs) of the elements this reader names, from the reference's Annex A. */
const TYPE_NAMES: Record<string, string> = {
  "10dd1035-2ac8-11d1-9b6b-0080c7bb5997": "Base Node",
  "10dd103e-2ac8-11d1-9b6b-0080c7bb5997": "Partition Node",
  "10dd101b-2ac8-11d1-9b6b-0080c7bb5997": "Group Node",
  "10dd102a-2ac8-11d1-9b6b-0080c7bb5997": "Instance Node",
  "ce357244-38fb-11d1-a506-006097bdc6e1": "Part Node",
  "ce357245-38fb-11d1-a506-006097bdc6e1": "Meta Data Node",
  "10dd102c-2ac8-11d1-9b6b-0080c7bb5997": "LOD Node",
  "10dd104c-2ac8-11d1-9b6b-0080c7bb5997": "Range LOD Node",
  "10dd10f3-2ac8-11d1-9b6b-0080c7bb5997": "Switch Node",
  "10dd1059-2ac8-11d1-9b6b-0080c7bb5997": "Base Shape Node",
  "10dd107f-2ac8-11d1-9b6b-0080c7bb5997": "Vertex Shape Node",
  "10dd1077-2ac8-11d1-9b6b-0080c7bb5997": "Tri-Strip Set Shape Node",
  "10dd1046-2ac8-11d1-9b6b-0080c7bb5997": "Polyline Set Shape Node",
  "98134716-0010-0818-1998-080009835d5a": "Point Set Shape Node",
  "10dd1048-2ac8-11d1-9b6b-0080c7bb5997": "Polygon Set Shape Node",
  "d239e7b6-dd77-4289-a07d-b0ee79f79494": "NULL Shape Node",
  "e40373c1-1ad9-11d3-9daf-00a0c9c7ddc2": "Primitive Set Shape Node",
  "10dd1030-2ac8-11d1-9b6b-0080c7bb5997": "Material Attribute",
  "10dd1073-2ac8-11d1-9b6b-0080c7bb5997": "Texture Image Attribute",
  "10dd1014-2ac8-11d1-9b6b-0080c7bb5997": "Draw Style Attribute",
  "10dd1096-2ac8-11d1-9b6b-0080c7bb5997": "Light Set Attribute",
  "10dd1028-2ac8-11d1-9b6b-0080c7bb5997": "Infinite Light Attribute",
  "10dd1045-2ac8-11d1-9b6b-0080c7bb5997": "Point Light Attribute",
  "10dd10c4-2ac8-11d1-9b6b-0080c7bb5997": "Linestyle Attribute",
  "8d57c010-e5cb-11d4-840e-00a0d2182f9d": "Pointstyle Attribute",
  "10dd1083-2ac8-11d1-9b6b-0080c7bb5997": "Geometric Transform Attribute",
  "aa1b831d-6e47-4fee-a865-cd7e1f2f39dc": "Texture Coordinate Generator Attribute",
  "10dd104b-2ac8-11d1-9b6b-0080c7bb5997": "Base Property Atom",
  "10dd106e-2ac8-11d1-9b6b-0080c7bb5997": "String Property Atom",
  "10dd102b-2ac8-11d1-9b6b-0080c7bb5997": "Integer Property Atom",
  "10dd1019-2ac8-11d1-9b6b-0080c7bb5997": "Floating Point Property Atom",
  "10dd1004-2ac8-11d1-9b6b-0080c7bb5997": "JT Object Reference Property Atom",
  "ce357246-38fb-11d1-a506-006097bdc6e1": "Date Property Atom",
  "e0b05be5-fbbd-11d1-a3a7-00aa00d10954": "Late Loaded Property Atom",
  "2e7db4be-c71a-4b18-9d07-c7227e9fef76": "Vector4f Property Atom",
  "10dd10a4-2ac8-11d1-9b6b-0080c7bb5997": "Base Shape LOD",
  "10dd10b0-2ac8-11d1-9b6b-0080c7bb5997": "Vertex Shape LOD",
  "10dd10ab-2ac8-11d1-9b6b-0080c7bb5997": "Tri-Strip Set Shape LOD",
  "10dd10a1-2ac8-11d1-9b6b-0080c7bb5997": "Polyline Set Shape LOD",
  "98134716-0011-0818-1998-080009835d5a": "Point Set Shape LOD",
  "3e637aed-2a89-41f8-a9fd-553737039682": "Null Shape LOD",
  "10dd109f-2ac8-11d1-9b6b-0080c7bb5997": "Polygon Set LOD",
  "873a70c0-2ac8-11d1-9b6b-0080c7bb5997": "JT B-Rep",
  "873a70e0-2ac9-11d1-9b6b-0080c7bb5997": "XT B-Rep",
  "873a70d0-2ac8-11d1-9b6b-0080c7bb5997": "Wireframe Rep",
  "ce357247-38fb-11d1-a506-006097bdc6e1": "Property Proxy Meta Data",
  "ce357249-38fb-11d1-a506-006097bdc6e1": "PMI Manager Meta Data",
  "f338a4af-d7d2-41c5-bcf2-c55a88b21e73": "JT ULP",
  "d67f8ea8-f524-4879-928c-4c3a561fb93a": "JT LWPA",
};

/** Millimetres in each unit of JT_PROP_MEASUREMENT_UNITS (the reference's list, lower case). */
const UNIT_MM: Record<string, number> = {
  millimeters: 1,
  millimetres: 1,
  micrometer: 0.001,
  micrometers: 0.001,
  centimeters: 10,
  centimetres: 10,
  decimeters: 100,
  decimetres: 100,
  meters: 1000,
  metres: 1000,
  kilometers: 1000000,
  kilometres: 1000000,
  mils: 0.0254,
  inches: 25.4,
  feet: 304.8,
  yards: 914.4,
  miles: 1609344,
};

/** Millimetres in one unit named by JT_PROP_MEASUREMENT_UNITS (case and spaces ignored), or undefined when the name is not one of the reference's. */
export function jtUnitFactorMm(name: string): number | undefined {
  // jt.wasm op 6, routed for parity (a lookup of one short string; its TypeScript body is jtUnitFactorMmTs)
  const out = wasm.call(6, [name]);
  return out === NO_WASM ? jtUnitFactorMmTs(name) : (out as number | undefined);
}

export function jtUnitFactorMmTs(name: string): number | undefined {
  // own keys only: "constructor" or "toString" are not units, though JS objects have them
  const key = name.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(UNIT_MM, key) ? UNIT_MM[key] : undefined;
}

/** A GUID's text, the way the reference writes it: its first three fields little-endian, then the bytes in order. */
function guidText(bytes: Uint8Array, at: number): string {
  const h = (i: number): string => bytes[at + i].toString(16).padStart(2, "0");
  const f = (...idx: number[]): string => idx.map(h).join("");
  return `${f(3, 2, 1, 0)}-${f(5, 4)}-${f(7, 6)}-${f(8, 9)}-${f(10, 11, 12, 13, 14, 15)}`;
}

/** A cursor over a byte range, reading the file's little-endian fields. Reads past the end throw. */
class Cursor {
  pos: number;
  constructor(readonly bytes: Uint8Array, pos = 0, readonly end = bytes.length) {
    this.pos = pos;
  }
  private take(n: number): number {
    if (this.pos + n > this.end) throw new Error("a JT element ends early");
    const p = this.pos;
    this.pos += n;
    return p;
  }
  get left(): number {
    return this.end - this.pos;
  }
  u8(): number {
    return this.bytes[this.take(1)];
  }
  i8(): number {
    const v = this.u8();
    return v >= 128 ? v - 256 : v;
  }
  i16(): number {
    const p = this.take(2);
    return ((this.bytes[p] | (this.bytes[p + 1] << 8)) << 16) >> 16;
  }
  u16(): number {
    const p = this.take(2);
    return this.bytes[p] | (this.bytes[p + 1] << 8);
  }
  i32(): number {
    const p = this.take(4);
    return this.bytes[p] | (this.bytes[p + 1] << 8) | (this.bytes[p + 2] << 16) | (this.bytes[p + 3] << 24);
  }
  u32(): number {
    return this.i32() >>> 0;
  }
  u64(): number {
    const lo = this.u32();
    const hi = this.u32();
    return hi * 2 ** 32 + lo;
  }
  f32(): number {
    const p = this.take(4);
    return new DataView(this.bytes.buffer, this.bytes.byteOffset + p, 4).getFloat32(0, true);
  }
  f64(): number {
    const p = this.take(8);
    return new DataView(this.bytes.buffer, this.bytes.byteOffset + p, 8).getFloat64(0, true);
  }
  guid(): string {
    const p = this.take(16);
    return guidText(this.bytes, p);
  }
  /** A length-prefixed UTF-16 string (the reference's MbString): an I32 count of characters, then two bytes each. */
  mbString(): string {
    const n = this.i32();
    if (n < 0 || n * 2 > this.left) throw new Error("a JT string runs past its element");
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u16());
    return s;
  }
  bytesOf(n: number): Uint8Array {
    const p = this.take(n);
    return this.bytes.subarray(p, p + n);
  }
  skip(n: number): void {
    this.take(n);
  }
}

/** One element of a segment: its type, its id (JT 9 and up keep it in the header; JT 8 in its data) and its data. */
export interface JtElement {
  typeId: string;
  /** -1 when the file keeps no id in the element header (JT 8: the id is the first field of its data) */
  objectId: number;
  base: number;
  data: Uint8Array;
}

/** A data segment: its id, its type, and its payload once inflated, with the elements in it. */
export interface JtSegment {
  id: string;
  type: number;
  length: number;
  /** "none", "zlib", "lzma" (XZ with LZMA2, decoded when `payload` is set) or "unknown" */
  compression: "none" | "zlib" | "lzma" | "unknown";
  /** why an LZMA segment did not decode, when it did not */
  error?: string;
  payload: Uint8Array | null;
  elements: JtElement[];
  /** the late-loaded property tables of an LSG segment, by node id: each key's and value's element ids */
  propertyTable?: Map<number, Map<number, number>>;
}

/** The file's header and its segments, as read. */
export interface JtFile {
  version: string;
  major: number;
  minor: number;
  lsgSegmentId: string;
  segments: JtSegment[];
  /** the elements of every segment by id (JT 9 and up), and the JT 8 ones by their data's id */
  elements: Map<number, JtElement>;
  /** segment id -> segment */
  bySegmentId: Map<string, JtSegment>;
}

/** What the header and table of contents say before any segment is read. */
function readHeader(bytes: Uint8Array): { version: string; major: number; minor: number; toc: number; lsgSegmentId: string; major10: boolean } {
  if (bytes.length < 105) throw new Error("not a JT file: it is too short for a header");
  const head = String.fromCharCode(...bytes.subarray(0, 80));
  const m = /^Version (\d+)\.(\d+)/.exec(head);
  if (!m) throw new Error("not a JT file: it has no version line");
  const major = Number(m[1]);
  const minor = Number(m[2]);
  if (major < 8 || major > 10) throw new Error(`a JT ${major}.${minor} file: only versions 8 to 10 are known`);
  const cur = new Cursor(bytes, 80);
  if (cur.u8() !== 0) throw new Error("a big-endian JT file: Rodeo reads little-endian JT only");
  cur.i32(); // the empty field
  const major10 = major >= 10;
  const toc = major10 ? cur.u64() : cur.u32();
  const lsgSegmentId = cur.guid();
  return { version: `${major}.${minor}`, major, minor, toc, lsgSegmentId, major10 };
}

/** Reads one element list from a payload. An end-of-elements marker (a 16-byte length, the null id) is returned as the stop. */
function walkElements(payload: Uint8Array, major: number, isLsg: boolean, minor: number): { elements: JtElement[]; end: number } {
  const elements: JtElement[] = [];
  const hasId = major > 8;
  let graphRead = major >= 10 && minor >= 5;
  let p = 0;
  while (p + 4 <= payload.length) {
    const len = new Cursor(payload, p).i32();
    if (len === 16) {
      // An end-of-elements marker: the reference's null object. An LSG has two (graph, then property atoms).
      if (!isLsg || graphRead) return { elements, end: p + 20 };
      graphRead = true;
      p += 20;
      continue;
    }
    if (len < 17 + (hasId ? 4 : 0) || p + 4 + len > payload.length) throw new Error("a JT element runs past its segment");
    const c = new Cursor(payload, p + 4, p + 4 + len);
    const typeId = c.guid();
    const base = c.u8();
    const objectId = hasId ? c.i32() : -1;
    elements.push({ typeId, base, objectId, data: payload.subarray(c.pos, p + 4 + len) });
    p += 4 + len;
  }
  return { elements, end: p };
}

/** An LSG's property table: its I16 version, its node count, then per node its id and (key, value) pairs ended by a 0 key. */
function readPropertyTable(payload: Uint8Array, at: number): Map<number, Map<number, number>> {
  const out = new Map<number, Map<number, number>>();
  const c = new Cursor(payload, at);
  c.i16();
  const count = c.i32();
  for (let i = 0; i < count; i++) {
    const node = c.i32();
    const pairs = new Map<number, number>();
    for (;;) {
      const key = c.i32();
      if (key === 0) break;
      pairs.set(key, c.i32());
    }
    out.set(node, pairs);
  }
  return out;
}

/** Reads a JT file's header, TOC and segments (the zlib ones inflated, the LZMA ones decoded where they can be). */
/** The segment types the JT specification names (1 to 18, 20, 24 and 30); others are counted as unknown. */
const KNOWN_SEGMENT_TYPES = new Set<number>([1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 24, 30]);

export function readJtFile(bytes: Uint8Array): JtFile {
  const h = readHeader(bytes);
  const tocCur = new Cursor(bytes, h.toc);
  const count = tocCur.i32();
  const entrySize = h.major10 ? 32 : 28;
  if (count < 0 || h.toc + 4 + count * entrySize > bytes.length) throw new Error("the JT table of contents runs past the file");
  const segments: JtSegment[] = [];
  const elements = new Map<number, JtElement>();
  const bySegmentId = new Map<string, JtSegment>();
  for (let i = 0; i < count; i++) {
    const e = new Cursor(bytes, h.toc + 4 + i * entrySize);
    const id = e.guid();
    const offset = h.major10 ? e.u64() : e.u32();
    const length = e.u32();
    const type = e.u32() >>> 24;
    if (offset + 24 > bytes.length || offset + length > bytes.length || length < 24) throw new Error("a JT segment runs past the file");
    const sc = new Cursor(bytes, offset, offset + length);
    if (sc.guid() !== id) throw new Error("a JT segment's id does not match its table entry");
    if (sc.i32() !== type) throw new Error("a JT segment's type does not match its table entry");
    if (sc.i32() !== length) throw new Error("a JT segment's length does not match its table entry");
    let payload: Uint8Array | null = null;
    let lzmaError: string | undefined;
    let compression: JtSegment["compression"] = "none";
    if (!KNOWN_SEGMENT_TYPES.has(type)) {
      // A segment type this reader does not know is not walked: its layout is not known.
      compression = "unknown";
    } else if (COMPRESSIBLE.has(type)) {
      const flag = sc.i32();
      const clen = sc.i32() - 1;
      const algo = sc.u8();
      if (flag === 2 && algo === 2) {
        compression = "zlib";
        payload = inflate(bytes.subarray(sc.pos, sc.pos + clen));
      } else if (flag === 3 && algo === 3) {
        // An XZ container with an LZMA2 filter. A segment that does not decode is kept as "lzma" with no payload,
        // so it is counted in `skipped` rather than failing the file.
        compression = "lzma";
        try {
          payload = decodeXz(bytes.subarray(sc.pos, sc.pos + clen));
        } catch (e) {
          lzmaError = (e as Error).message;
          payload = null;
        }
      } else if (algo === 1) {
        payload = bytes.subarray(sc.pos, sc.pos + clen);
      } else {
        compression = "unknown";
      }
    } else {
      payload = bytes.subarray(offset + 24, offset + length);
    }
    const seg: JtSegment = { id, type, length, compression, payload, elements: [], error: lzmaError };
    if (payload) {
      const isLsg = id === h.lsgSegmentId;
      const walked = walkElements(payload, h.major, isLsg, h.minor);
      seg.elements = walked.elements;
      if (isLsg) seg.propertyTable = readPropertyTable(payload, walked.end);
    }
    for (const el of seg.elements) if (el.objectId >= 0) elements.set(el.objectId, el);
    segments.push(seg);
    bySegmentId.set(id, seg);
  }
  return { version: h.version, major: h.major, minor: h.minor, lsgSegmentId: h.lsgSegmentId, segments, elements, bySegmentId };
}

/** The census: segments by type and elements by type name, with the segments refused and why. */
export interface JtCensus {
  version: string;
  segments: { type: number; count: number; compressed: Record<string, number> }[];
  elements: Record<string, { count: number; bytes: number }>;
  unknownTypes: Record<string, number>;
  lzmaSegments: number;
  lzmaBytes: number;
}

/** A record's own value at `key`: never one an object inherits ("constructor", "toString"), which a made-up file's type id or compression could name. */
function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/** Counts a read file's segments and elements, by type, for the ledger and the checks. */
export function censusJt(file: JtFile): JtCensus {
  const byType = new Map<number, { count: number; compressed: Record<string, number> }>();
  let lzmaSegments = 0;
  let lzmaBytes = 0;
  // The elements are counted in two passes over flat arrays: each element's type id is looked up once, in a dictionary
  // (its index in order of first sight), and its data's length kept; the names are then made once per type id, in the
  // order an element-by-element walk would make them (a name or unknown type id first seen at its first element), so the
  // records' keys come in the same order and the census is the same. 13 times faster than the element-by-element record
  // updates on 120,000 elements (17 ms to 1.3, 2026-12-15).
  const typeAt = new Map<string, number>();
  const typeIds: string[] = [];
  const kinds: number[] = [];
  const sizes: number[] = [];
  for (const seg of file.segments) {
    const t = byType.get(seg.type) ?? { count: 0, compressed: {} };
    t.count++;
    t.compressed[seg.compression] = (own(t.compressed, seg.compression) ?? 0) + 1;
    byType.set(seg.type, t);
    if (seg.compression === "lzma") {
      lzmaSegments++;
      lzmaBytes += seg.length;
    }
    for (const el of seg.elements) {
      let d = typeAt.get(el.typeId);
      if (d === undefined) {
        d = typeIds.length;
        typeAt.set(el.typeId, d);
        typeIds.push(el.typeId);
      }
      kinds.push(d);
      sizes.push(el.data.length);
    }
  }
  const counts = new Float64Array(typeIds.length);
  const bytes = new Float64Array(typeIds.length);
  for (let i = 0; i < kinds.length; i++) {
    counts[kinds[i]]++;
    bytes[kinds[i]] += sizes[i];
  }
  const names: Record<string, { count: number; bytes: number }> = {};
  const unknownTypes: Record<string, number> = {};
  for (let d = 0; d < typeIds.length; d++) {
    const typeId = typeIds[d];
    const known = own(TYPE_NAMES, typeId);
    const name = known ?? `unnamed ${typeId}`;
    const n = own(names, name) ?? { count: 0, bytes: 0 };
    n.count += counts[d];
    n.bytes += bytes[d];
    names[name] = n;
    if (!known) unknownTypes[typeId] = (own(unknownTypes, typeId) ?? 0) + counts[d];
  }
  return {
    version: file.version,
    segments: [...byType.entries()].sort((a, b) => a[0] - b[0]).map(([type, t]) => ({ type, ...t })),
    elements: names,
    unknownTypes,
    lzmaSegments,
    lzmaBytes,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The LSG: nodes, attributes and property atoms, read from their elements.
// ---------------------------------------------------------------------------------------------------------------

interface Node {
  id: number;
  kind: "partition" | "group" | "instance" | "part" | "lod" | "shape" | "other";
  children: number[];
  attrs: number[];
  /** the file's own name for a shape or part that has no name of its own */
  typeId: string;
}

type Mat = number[]; // 16 numbers, row-major, row vectors (p' = p · M), as the reference writes them

const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A · B, row-major with row vectors (so A is applied first). */
function mul(a: Mat, b: Mat): Mat {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = s;
    }
  return out;
}

/** A property atom's text (a string atom) or a number (an integer atom), or null for a kind not read. */
type Atom = { kind: "string"; value: string } | { kind: "int"; value: number } | { kind: "late"; segment: string; type: number } | null;

/** Reads a property atom element. The base fields of JT 8 start with its id. */
function readAtom(el: JtElement, major: number): Atom {
  const c = new Cursor(el.data);
  if (major === 8) c.i32();
  else if (major === 9) c.i16();
  else c.u8();
  c.u32(); // state flags
  if (el.typeId === "10dd106e-2ac8-11d1-9b6b-0080c7bb5997") {
    if (major > 8) (major > 9 ? c.u8() : c.i16());
    return { kind: "string", value: c.mbString() };
  }
  if (el.typeId === "10dd102b-2ac8-11d1-9b6b-0080c7bb5997") {
    if (major > 8) (major > 9 ? c.u8() : c.i16());
    return { kind: "int", value: c.i32() };
  }
  if (el.typeId === "e0b05be5-fbbd-11d1-a3a7-00aa00d10954") {
    if (major > 8) (major > 9 ? c.u8() : c.i16());
    const segment = c.guid();
    return { kind: "late", segment, type: c.i32() };
  }
  return null;
}

/** A material attribute's diffuse colour, 0..1, from its element. */
function readDiffuse(el: JtElement, major: number): { r: number; g: number; b: number } {
  const c = new Cursor(el.data);
  if (major === 8) c.i32();
  else if (major === 9) c.i16();
  else c.u8();
  c.u8(); // the attribute's state flags
  c.u32(); // the field inhibit flags
  if (major > 8) (major > 9 ? c.u8() : c.i16()); // the material's own version
  const flags = c.u16();
  if (major === 8) {
    if ((flags & 0x2) === 0) c.skip(16);
    else c.skip(4);
  } else {
    // JT 9's ambient colour: a grey value when the version is 2 (not read here), else four floats.
    c.skip(16);
  }
  const d = { r: c.f32(), g: c.f32(), b: c.f32() };
  return d;
}

/**
 * A geometric transform attribute: its id, then its base fields (a version from JT 9, the state flags, the field
 * inhibit flags and from JT 10 the final flags), its own version from JT 9, its stored-values mask and the values
 * the mask stores (F64 when the element has room for them, else F32).
 */
function readTransform(el: JtElement, major: number): { id: number; m: Mat } {
  const c = new Cursor(el.data);
  let id = el.objectId;
  if (major === 8) id = c.i32();
  else if (major === 9) c.i16();
  else c.u8();
  c.u8(); // state flags
  c.u32(); // field inhibit flags
  if (major >= 10) c.u32(); // field final flags
  if (major === 9) c.i16();
  else if (major >= 10) c.u8();
  const mask = c.u16();
  let stored = 0;
  for (let i = 0; i < 16; i++) if (mask & (1 << (15 - i))) stored++;
  const f64 = c.left >= stored * 8;
  const m = [...IDENTITY];
  for (let i = 0; i < 16; i++) if (mask & (1 << (15 - i))) m[i] = f64 ? c.f64() : c.f32();
  return { id, m };
}

/** Reads a node element into the tree: its kind, children and attributes. */
function readNode(el: JtElement, major: number): Node | null {
  const kind = TYPE_NAMES[el.typeId];
  const c = new Cursor(el.data);
  const base = (): { id: number; attrs: number[] } => {
    let id = el.objectId;
    if (major === 8) id = c.i32();
    else if (major === 9) c.i16();
    else c.u8();
    c.u32(); // node flags
    const n = c.i32();
    const attrs: number[] = [];
    for (let i = 0; i < n; i++) attrs.push(c.i32());
    return { id, attrs };
  };
  const childrenAfterVersion = (): number[] => {
    if (major === 9) c.i16();
    else if (major >= 10) c.u8();
    const n = c.i32();
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(c.i32());
    return out;
  };
  if (kind === "LOD Node" || kind === "Range LOD Node" || kind === "Switch Node") {
    // A level-of-detail node shows one of its children at a time: the first is the most detailed (the reference's LOD 0).
    const b = base();
    const children = childrenAfterVersion();
    return { id: b.id, kind: "lod", children, attrs: b.attrs, typeId: el.typeId };
  }
  if (kind === "Partition Node" || kind === "Group Node") {
    const b = base();
    // The group's child list, after its version field; a partition's own fields follow it and are not read here.
    const children = childrenAfterVersion();
    return { id: b.id, kind: kind === "Partition Node" ? "partition" : "group", children, attrs: b.attrs, typeId: el.typeId };
  }
  if (kind === "Instance Node") {
    const b = base();
    if (major === 9) c.i16();
    else if (major >= 10) c.u8();
    return { id: b.id, kind: "instance", children: [c.i32()], attrs: b.attrs, typeId: el.typeId };
  }
  if (kind === "Part Node" || kind === "Meta Data Node") {
    const b = base();
    const children = childrenAfterVersion();
    return { id: b.id, kind: "part", children, attrs: b.attrs, typeId: el.typeId };
  }
  if (kind && kind.endsWith("Shape Node")) {
    const b = base();
    return { id: b.id, kind: "shape", children: [], attrs: b.attrs, typeId: el.typeId };
  }
  if (kind === "Base Node") {
    const b = base();
    return { id: b.id, kind: "other", children: [], attrs: b.attrs, typeId: el.typeId };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Shape geometry: the JT 8 vertex-based Tri-Strip Set Shape LOD with unquantised vertices.
// ---------------------------------------------------------------------------------------------------------------

/** The little-endian float32 values of a byte range (the file's order, whatever the machine's). */
function floatsLE(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(Math.floor(bytes.byteLength / 4));
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

/** Why a shape LOD could not be read, counted by kind in the reader's `skipped`. */
class ShapeSkip extends Error {}

/** A uniform quantiser's range and bit count, read from the file (13.2.1 of the reference). */
interface Quant {
  min: number;
  max: number;
  bits: number;
}

function readQuant(c: Cursor): Quant {
  const min = c.f32();
  const max = c.f32();
  const bits = c.u8();
  if (bits > 32) throw new ShapeSkip("shape with a quantiser of more than 32 bits");
  return { min, max, bits };
}

/** The value a code stands for, 13.2.1 run backwards: code / (2^bits - 1) scaled over the range, from its minimum. */
function dequantize(codes: readonly number[], q: Quant): number[] {
  const top = q.bits < 32 ? 2 ** q.bits - 1 : 0xffffffff;
  const range = q.max - q.min;
  return codes.map((code) => (range === 0 || top === 0 ? q.min : (code * range) / top + q.min));
}

/** A CDP list read as values with the given predictor, from the cursor's position (which moves past it). */
function readList(c: Cursor, predictor: JtPredictor): number[] {
  const src = { bytes: c.bytes, pos: c.pos };
  const out = readVec(src, predictor);
  c.pos = src.pos;
  return out;
}

/**
 * A JT 8 Tri-Strip Set Shape LOD's triangles, in the shape's own coordinates, as flat x, y, z triples per face.
 * Its vertex records are raw floats when the vertices are not quantised (bits per vertex 0), else quantised
 * codes whose coordinates are dequantised here; the strips' start indices are a BITLENGTH CDP. The normal,
 * texture and colour arrays of a quantised shape are read past and not kept.
 */
export function readTriStripJt8(data: Uint8Array): number[][] {
  const c = new Cursor(data);
  // The Vertex Shape LOD: its version, its binding attributes, its quantisation, then the tri-strip's own version.
  if (c.i16() !== 1) throw new ShapeSkip("shape whose mesh version is not 1");
  c.i32(); // binding attributes of the shape LOD (the vertex-based rep below has its own)
  c.skip(4); // the shape LOD's quantisation
  c.i16(); // the tri-strip's version
  // The vertex-based compressed rep: its version, its normal, texture and colour bindings, its quantisation.
  if (c.i16() !== 1) throw new ShapeSkip("shape whose vertex data version is not 1");
  const normalBinding = c.u8();
  const texBinding = c.u8();
  const colBinding = c.u8();
  const bitsPerVertex = c.u8();
  c.skip(1); // the normal bits factor
  c.skip(2); // the texture and colour bits: each array carries its own quantisers
  // The primitive list: where each strip starts in the vertex records, a CDP of stride-1 residuals.
  const starts = readList(c, "stride1");
  let positions: number[][];
  if (bitsPerVertex === 0) {
    const uncompressed = c.i32();
    const compressed = c.i32();
    let floats: Float32Array;
    if (compressed < 0) {
      floats = floatsLE(c.bytesOf(-compressed));
    } else if (compressed > 0) {
      const raw = inflate(c.bytesOf(compressed));
      if (raw.length !== uncompressed) throw new ShapeSkip("shape whose packed vertices are not their stated length");
      floats = floatsLE(raw);
    } else {
      throw new ShapeSkip("shape with no vertex data");
    }
    const perVertex = (texBinding === 1 ? 2 : 0) + (colBinding === 1 ? 3 : 0) + (normalBinding === 1 ? 3 : 0) + 3;
    const count = Math.floor(floats.length / perVertex);
    positions = [];
    for (let v = 0; v < count; v++) {
      const o = v * perVertex + perVertex - 3;
      positions.push([floats[o], floats[o + 1], floats[o + 2]]);
    }
  } else {
    // Quantised: the three coordinate arrays, then the normal, texture and colour arrays (read past), then the vertex order.
    const qx = readQuant(c);
    const qy = readQuant(c);
    const qz = readQuant(c);
    if (qx.bits !== qy.bits || qx.bits !== qz.bits) throw new ShapeSkip("shape whose coordinates are packed in different bit counts");
    const count = c.i32();
    const xs = dequantize(readList(c, "lag1"), qx);
    const ys = dequantize(readList(c, "lag1"), qy);
    const zs = dequantize(readList(c, "lag1"), qz);
    if (xs.length !== count || ys.length !== count || zs.length !== count) throw new ShapeSkip("shape whose coordinate count is not its stated one");
    if (normalBinding !== 0) {
      c.u8();
      c.i32();
      for (let i = 0; i < 4; i++) readList(c, "lag1");
    }
    if (texBinding !== 0) {
      readQuant(c);
      readQuant(c);
      c.u8();
      readList(c, "lag1");
      readList(c, "lag1");
    }
    if (colBinding !== 0) {
      const hsv = c.u8();
      if (hsv === 1) c.skip(4);
      else for (let i = 0; i < 4; i++) readQuant(c);
      c.skip(2); // the colour's bit count and float count
      const flag = c.u8();
      if (flag === 0) readList(c, "null");
      else for (let i = 0; i < 4; i++) readList(c, "lag1");
    }
    const order = readList(c, "stripIndex");
    positions = order.map((v) => {
      if (v < 0 || v >= count) throw new ShapeSkip("shape with a vertex index outside its coordinates");
      return [xs[v], ys[v], zs[v]];
    });
  }
  const vertexCount = positions.length;
  const faces: number[][] = [];
  for (let s = 0; s < starts.length; s++) {
    const a = starts[s];
    const b = s + 1 < starts.length ? starts[s + 1] : vertexCount;
    if (a < 0 || b > vertexCount || a > b) throw new ShapeSkip("shape with a strip outside its vertices");
    for (let j = a; j < b - 2; j++) {
      const odd = (j - a) % 2 === 1;
      const tri = odd ? [j + 1, j, j + 2] : [j, j + 1, j + 2];
      const face: number[] = [];
      for (const v of tri) face.push(...positions[v]);
      faces.push(face);
    }
  }
  return faces;
}

// ---------------------------------------------------------------------------------------------------------------
// The model: the LSG walked from its root, each part placed by the transforms above it.
// ---------------------------------------------------------------------------------------------------------------

/** Reads a JT file into a model, or throws an Error naming why it cannot be read. */
export function parseJt(bytes: Uint8Array): MeshFile {
  const file = readJtFile(bytes);
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const skip = (kind: string, n = 1): void => {
    skipped[kind] = (skipped[kind] ?? 0) + n;
  };
  for (const seg of file.segments) {
    if (seg.compression === "lzma" && !seg.payload) {
      skip("segment that did not decode", 1);
      warnings.push(`an LZMA segment did not decode: ${seg.error ?? "no payload"}`);
    }
    if (seg.compression === "unknown") skip("segment of a type or packing not known", 1);
  }
  const lsg = file.bySegmentId.get(file.lsgSegmentId);
  if (!lsg || !lsg.payload) throw new Error("this JT file's logical scene graph is missing or compressed with LZMA, which Rodeo cannot read");

  // The nodes, by id, and the attributes that matter (transforms, diffuse colours).
  const nodes = new Map<number, Node>();
  const attrs = new Map<number, { kind: "matrix"; m: Mat } | { kind: "colour"; c: { r: number; g: number; b: number } }>();
  const atoms = new Map<number, Atom>();
  for (const el of lsg.elements) {
    const k = TYPE_NAMES[el.typeId];
    if (!k) continue;
    try {
      const n = readNode(el, file.major);
      if (n) {
        nodes.set(n.id, n);
        continue;
      }
      if (k === "Material Attribute") {
        const id = file.major === 8 ? new Cursor(el.data).i32() : el.objectId;
        const d = readDiffuse(el, file.major);
        if (d) attrs.set(id, { kind: "colour", c: d });
      } else if (k === "Geometric Transform Attribute") {
        const g = readTransform(el, file.major);
        attrs.set(g.id, { kind: "matrix", m: g.m });
      } else if (k.endsWith("Atom")) {
        atoms.set(el.objectId >= 0 ? el.objectId : new Cursor(el.data).i32(), readAtom(el, file.major));
      }
    } catch {
      skip(`element that could not be read (${k})`, 1);
    }
  }
  // A property atom's key is its string; the value of each (key, value) pair is one atom.
  const nodeName = (id: number): string | null => {
    const table = lsg.propertyTable?.get(id);
    if (!table) return null;
    for (const [keyId, valueId] of table) {
      const key = atoms.get(keyId);
      const val = atoms.get(valueId);
      if (key?.kind === "string" && val?.kind === "string" && key.value === "JT_PROP_NAME") return val.value;
    }
    return null;
  };
  // The model's units: the JT_PROP_MEASUREMENT_UNITS of the first node that says them, millimetres when none does.
  let mm = 1;
  let unitsFound = false;
  for (const [id] of nodes) {
    const table = lsg.propertyTable?.get(id);
    if (!table) continue;
    for (const [keyId, valueId] of table) {
      const key = atoms.get(keyId);
      const val = atoms.get(valueId);
      if (key?.kind === "string" && key.value === "JT_PROP_MEASUREMENT_UNITS" && val?.kind === "string" && !unitsFound) {
        const factor = jtUnitFactorMm(val.value);
        if (factor !== undefined) {
          mm = factor;
          unitsFound = true;
        } else {
          warnings.push(`JT units "${val.value}" are not known; the model is taken as millimetres`);
          unitsFound = true;
        }
      }
    }
    if (unitsFound) break;
  }
  if (!unitsFound) warnings.push("the file does not name its units, so they are taken as millimetres");
  const lateSegment = (id: number): { segment: string; type: number } | null => {
    const table = lsg.propertyTable?.get(id);
    if (!table) return null;
    for (const valueId of table.values()) {
      const v = atoms.get(valueId);
      if (v?.kind === "late") return { segment: v.segment, type: v.type };
    }
    return null;
  };
  const colourOf = (ids: number[]): { r: number; g: number; b: number } | undefined => {
    for (const a of ids) {
      const v = attrs.get(a);
      if (v?.kind === "colour") return v.c;
    }
    return undefined;
  };
  const matrixOf = (ids: number[]): Mat => {
    let m = IDENTITY;
    for (const a of ids) {
      const v = attrs.get(a);
      if (v?.kind === "matrix") m = mul(v.m, m);
    }
    return m;
  };

  const parts: MeshPart[] = [];
  const shapeCache = new Map<string, number[][] | null>();
  const walk = (id: number, parentM: Mat, depth: number, label: string | null, colourFromAbove?: { r: number; g: number; b: number }): void => {
    if (depth > MAX_DEPTH) {
      skip("node with too deep a nesting", 1);
      return;
    }
    const node = nodes.get(id);
    if (!node) {
      skip("node not in the file", 1);
      return;
    }
    const local = matrixOf(node.attrs);
    const m = mul(local, parentM);
    const name = nodeName(id) ?? label;
    const colour = colourOf(node.attrs) ?? colourFromAbove;
    if (node.kind === "shape") {
      const link = lateSegment(id);
      if (!link) {
        skip("shape with no LOD link", 1);
        return;
      }
      const seg = file.bySegmentId.get(link.segment);
      if (!seg) {
        skip("shape whose LOD segment is not in the file", 1);
        return;
      }
      if (!seg.payload) {
        skip("shape whose segment did not decode", 1);
        return;
      }
      let faces = shapeCache.get(link.segment) ?? null;
      if (!shapeCache.has(link.segment)) {
        try {
          const el = seg.elements.find((e) => e.typeId === "10dd10ab-2ac8-11d1-9b6b-0080c7bb5997");
          if (!el) throw new ShapeSkip("shape with no tri-strip mesh");
          if (file.major === 8) faces = readTriStripJt8(el.data);
          else if (file.major === 9 || file.major === 10) faces = readTopoMesh(el.data, file.major);
          else throw new ShapeSkip("shape with a topologically compressed mesh of an unknown version");
        } catch (e) {
          if (e instanceof ShapeSkip) skip(e.message, 1);
          else {
            skip("shape whose mesh could not be read", 1);
            warnings.push(`a shape's mesh could not be read: ${e instanceof Error ? e.message : String(e)}`);
          }
          faces = null;
        }
        shapeCache.set(link.segment, faces);
      }
      if (!faces || faces.length === 0) return;
      const placed = faces.map((f) => placeFace(f, m));
      parts.push({ name: name ?? "Part", ...flatFaces(placed), ...(colour ? { color: colour } : {}) });
      return;
    }
    // A level-of-detail node descends into its first child only, its most detailed level.
    const kids = node.kind === "lod" ? node.children.slice(0, 1) : node.children;
    for (const child of kids) walk(child, m, depth + 1, name, colour);
  };
  const root = lsg.elements[0];
  const rootNode = root ? readNode(root, file.major) : null;
  if (!rootNode) throw new Error("this JT file's logical scene graph has no root node");
  walk(rootNode.id, IDENTITY, 0, null);
  if (parts.length === 0) warnings.push("no part of this JT file could be read");
  return {
    parts,
    skipped,
    warnings,
    frame: { mm, yUp: false },
  };
}

function placeFace(f: number[], m: Mat): number[] {
  const out: number[] = [];
  for (let i = 0; i < f.length; i += 3) {
    const x = f[i];
    const y = f[i + 1];
    const z = f[i + 2];
    const w = x * m[3] + y * m[7] + z * m[11] + m[15];
    out.push(
      (x * m[0] + y * m[4] + z * m[8] + m[12]) / (w || 1),
      (x * m[1] + y * m[5] + z * m[9] + m[13]) / (w || 1),
      (x * m[2] + y * m[6] + z * m[10] + m[14]) / (w || 1),
    );
  }
  return out;
}


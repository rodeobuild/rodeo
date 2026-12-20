// Navisworks cache and document files, .nwc and .nwd, the reading side (no DOM). parseNavisworks reads a
// model's LcUStream container: its DbCache directory names the segments, the logical hierarchy gives each
// leaf its name and group, the fragments place each geometry record with its pose and colour, and the geometry
// segment's records give the triangle strips. Each fragment's triangles become a part, one part per tree leaf
// per colour, placed in the file's own frame (Navisworks is z up; the units are the file's, and the frame says
// millimetres per unit only when the file names a Revit loader). Polylines, points, text and parametric
// records are left out and counted. A .nwf federation names its models and opens nothing here: readNwf lists
// them.
//
// Ported from IOExtend/NwcIO (MIT, Copyright (c) 2026 mahach666; https://github.com/IOExtend/NwcIO; the licence is
// in web/public/licences/nwcio.txt), the reader's
// chunk framing (src/NwcIO/Internal/Container), object graph and hierarchy (Internal/Parsing/LcObjectReader.cs,
// HierarchyParser.cs, FragmentParser.cs), and triangle strip, token, packed and palette decoding
// (GeometryRecordParser.cs, GeometrySegmentReader.cs), following docs/format-notes.md of that project. The
// zlib streams are inflated with Rodeo's own inflate (@rodeo.build/codecs, flate.ts), which does not say how many bytes it
// read, so each stream's end is found from its Adler-32 trailer; the directory's lengths are used where it
// gives them.

import { inflate } from "@rodeo.build/codecs";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { decodeLatin1, FacesBuilder, type MeshPart } from "@rodeo.build/format";

/** A part as the reader builds it: its faces as a builder, its other keys as they are set. */
type PartDraft = Omit<MeshPart, "xyz" | "starts"> & { faces: FacesBuilder };

/** The reader's part made flat where its faces stood (flatPart's key order). */
function finishPart(p: PartDraft): MeshPart {
  const f = p.faces.done();
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(p)) {
    if (k === "faces") {
      out.xyz = f.xyz;
      out.starts = f.starts;
    } else out[k] = (p as unknown as Record<string, unknown>)[k];
  }
  return out as unknown as MeshPart;
}
import type { Property, PropertySets } from "@rodeo.build/vwx/building";

const SECTION = "#LcUStream";
const FIRST_ID = 100;
const MAX_NESTING = 256;
/** The millimetres in one foot: the unit a Revit loader writes coordinates in (no file names it). */
const MM_PER_FOOT = 304.8;

// ---------------------------------------------------------------------------------------------------------------
// Container: section headers, zlib streams, the DbCache directory and its segments.
// ---------------------------------------------------------------------------------------------------------------

/** One `#LcUStream-V1.1 ...` header line, with its tokens after the format name. */
export interface NavisworksSection {
  offset: number;
  headerLength: number;
  tokens: string[];
  /** "C" or "utf8" */
  encoding: string | null;
  /** "lichunk-008", "lizlib" or null */
  marker: string | null;
  /** the internal version from a `navisworks:NNN` token, or null */
  navisworks: number | null;
}

/** One entry of the DbCache directory: a named segment of the file and where it is. */
export interface NavisworksEntry {
  name: string;
  flags: number;
  offset: number;
  length: number;
  a: number;
  b: number;
}

/** What a read counted, for the checks: fragments, records, the triangles they place and the fragments that disagree. */
export interface NavisworksStats {
  /** the zlib chunk streams of the geometry segment */
  chunks: number;
  fragments: number;
  records: number;
  recordsParsed: number;
  /** the sum of the fragments' own triangle counts (their `a` field) */
  primitives: number;
  /** the triangles the triangle records give, over the fragments placed */
  triangles: number;
  /** triangle fragments whose record's triangle count is not their own `a` */
  fragmentMismatches: number;
}

/** The section headers of a file, in file order. */
export function navisworksSections(bytes: Uint8Array): NavisworksSection[] {
  const out: NavisworksSection[] = [];
  for (let i = indexOfAscii(bytes, SECTION, 0); i >= 0; i = indexOfAscii(bytes, SECTION, i + 1)) {
    // A header ends at its newline; a header-only file may run its next header straight on, so that ends it too.
    let end = i + 1;
    while (end < bytes.length && bytes[end] !== 0x0a && indexOfAscii(bytes.subarray(end, end + SECTION.length), SECTION, 0) !== 0) end++;
    const newline = end < bytes.length && bytes[end] === 0x0a;
    const tokens = asciiOf(bytes, i, end).split(" ").slice(1);
    out.push({
      offset: i,
      headerLength: end - i + (newline ? 1 : 0),
      tokens,
      encoding: tokens.find((t) => t === "C" || t === "utf8") ?? null,
      marker: tokens.find((t) => t.startsWith("lichunk-") || t === "lizlib") ?? null,
      navisworks: numberOf(tokens.find((t) => t.startsWith("navisworks:"))),
    });
    // The scan resumes at the header's end, which may be the next header's own first byte.
    i = end - 1;
  }
  return out;
}

function numberOf(token: string | undefined): number | null {
  if (!token) return null;
  const n = Number(token.slice(token.indexOf(":") + 1));
  return Number.isInteger(n) ? n : null;
}

/** The Adler-32 of bytes, the trailer of every zlib stream. */
function adler32(d: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < d.length; ) {
    const end = Math.min(d.length, i + 5552);
    for (; i < end; i++) {
      a += d[i];
      b += a;
    }
    a %= MOD;
    b %= MOD;
  }
  return b * 65536 + a;
}

/**
 * The zlib stream at `start`, inflated, and its end. The end is the first position whose four bytes before it are
 * the Adler-32 of the inflated output: flate.ts does not report how far it read, and the trailer is what a zlib
 * stream ends with.
 */
function zlibAt(bytes: Uint8Array, start: number, limit: number): { data: Uint8Array; end: number } {
  const data = inflate(bytes.subarray(start, limit));
  const want = adler32(data);
  const b0 = (want >>> 24) & 0xff;
  const b1 = (want >>> 16) & 0xff;
  const b2 = (want >>> 8) & 0xff;
  const b3 = want & 0xff;
  for (let end = start + 6; end <= limit; end++) {
    if (bytes[end - 4] === b0 && bytes[end - 3] === b1 && bytes[end - 2] === b2 && bytes[end - 1] === b3) {
      return { data, end };
    }
  }
  throw new Error("the zlib stream has no Adler-32 trailer where its output ends");
}

/** The first zlib stream at or after `from`, skipping the zero bytes and framing text before it. */
function firstZlib(bytes: Uint8Array, from: number, limit: number): number {
  for (let i = from; i + 1 < limit; i++) {
    if (bytes[i] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(bytes[i + 1])) return i;
  }
  return -1;
}

/** The DbCache directory: the segments the file lists, in file order (docs/format-notes.md §2.7). */
export function navisworksDirectory(bytes: Uint8Array): NavisworksEntry[] | null {
  const sections = navisworksSections(bytes);
  // Section 1 holds the directory alone; a file without a second section uses the lenient scan, which is not read.
  if (sections.length < 2) return null;
  const start = firstZlib(bytes, sections[1].offset + sections[1].headerLength, bytes.length);
  if (start < 0) return null;
  const { data } = zlibAt(bytes, start, bytes.length);
  return parseDirectory(data);
}

function parseDirectory(d: Uint8Array): NavisworksEntry[] | null {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (d.length < 8 || v.getInt32(0, true) !== -1) return null;
  const count = v.getInt32(4, true);
  if (count < 0 || count > (d.length - 8) / 32) throw new Error("the DbCache directory's entry count is out of range");
  const entries: NavisworksEntry[] = [];
  let pos = 8;
  const need = (n: number): void => {
    if (d.length - pos < n) throw new Error("the DbCache directory ends inside an entry");
  };
  for (let i = 0; i < count; i++) {
    need(4);
    const nameLen = v.getInt32(pos, true);
    pos += 4;
    // the pad in plain arithmetic: `& ~3` wraps a length near 2^31 to a negative pad, and the bytes then run past the data
    const padded = nameLen + 3 - ((nameLen + 3) % 4);
    if (nameLen < 0 || padded > d.length - pos) throw new Error("a DbCache entry name is out of range");
    const name = new TextDecoder().decode(d.subarray(pos, pos + nameLen));
    pos += padded;
    need(8);
    const flags = v.getInt32(pos, true);
    pos += 4;
    if (pos % 8 === 4) {
      need(4);
      if (v.getInt32(pos, true) !== 0) throw new Error("a DbCache entry's alignment pad is not zero");
      pos += 4;
    }
    need(24);
    const offset = Number(v.getBigInt64(pos, true));
    const length = Number(v.getBigInt64(pos + 8, true));
    const a = v.getInt32(pos + 16, true);
    const b = v.getInt32(pos + 20, true);
    pos += 24;
    if (offset < 0 || length < 0) throw new Error("a DbCache entry has a negative offset or length");
    entries.push({ name, flags, offset, length, a, b });
  }
  if (pos !== d.length) throw new Error("the DbCache directory has bytes after its last entry");
  return entries;
}

/** The inflated data of a directory segment: a single zlib stream, or a 4-byte prefix and zlib streams with the TOC last. */
function segmentData(bytes: Uint8Array, entry: NavisworksEntry): { data: Uint8Array; chunks: Uint8Array[] | null } {
  const end = entry.offset + entry.length;
  if (end > bytes.length) throw new Error(`the segment ${entry.name} runs past the end of the file`);
  if (entry.a === 0 && entry.b === 0) {
    return { data: inflate(bytes.subarray(entry.offset, end)), chunks: null };
  }
  if (entry.a === 4) {
    // The last stream is the TOC: its compressed length is b, and the geometry chunks come before it, in the TOC's order.
    const tocStart = end - entry.b;
    const toc = inflate(bytes.subarray(tocStart, end));
    const v = new DataView(toc.buffer, toc.byteOffset, toc.byteLength);
    const ch = v.getInt32(4, true);
    const chunks: Uint8Array[] = [];
    let at = entry.offset + 4;
    for (let i = 0; i < ch; i++) {
      const size = v.getInt32(8 + 4 * i, true);
      chunks.push(inflate(bytes.subarray(at, at + size)));
      at += size;
    }
    return { data: toc, chunks };
  }
  throw new Error(`the segment ${entry.name} has an unknown (a, b) shape`);
}

function segmentNamed(entries: NavisworksEntry[], name: string): NavisworksEntry | undefined {
  return entries.find((e) => e.name.slice(e.name.lastIndexOf("\\") + 1) === name);
}

// ---------------------------------------------------------------------------------------------------------------
// Object graph: the LcObjectReader grammar (docs/format-notes.md §2.2).
// ---------------------------------------------------------------------------------------------------------------

class ObjectReader {
  pos = 0;
  private readonly view: DataView;
  private readonly objects: { cls: number; body: unknown }[] = [];
  private depth = 0;

  constructor(
    readonly d: Uint8Array,
    private readonly segment: string,
  ) {
    this.view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  }

  /** The id the next new object takes. */
  get next(): number {
    return FIRST_ID + this.objects.length;
  }

  fail(rule: string): Error {
    return new Error(`${this.segment} at byte ${this.pos}: ${rule}`);
  }

  private take(n: number, what: string): number {
    if (this.d.length - this.pos < n) throw this.fail(`${what} passes the end of the data`);
    const at = this.pos;
    this.pos += n;
    return at;
  }

  i32(): number {
    return this.view.getInt32(this.take(4, "i32"), true);
  }

  peekI32(): number {
    if (this.d.length - this.pos < 4) throw this.fail("i32 passes the end of the data");
    return this.view.getInt32(this.pos, true);
  }

  f32(): number {
    return this.view.getFloat32(this.take(4, "f32"), true);
  }

  private align8(what: string): void {
    if (this.pos % 8 === 4 && this.i32() !== 0) throw this.fail(`${what} alignment pad is not zero`);
  }

  f64(): number {
    this.align8("f64");
    return this.view.getFloat64(this.take(8, "f64"), true);
  }

  i64(): number {
    this.align8("i64");
    return Number(this.view.getBigInt64(this.take(8, "i64"), true));
  }

  /** [len][UTF-8 bytes][zero pad to 4]; a length of -1 is null. */
  str(): string | null {
    const len = this.i32();
    if (len === -1) return null;
    if (len < 0) throw this.fail(`byte length ${len} is negative`);
    const padded = (len + 3) & ~3;
    if (len > this.d.length - this.pos || padded > this.d.length - this.pos) throw this.fail(`${len} bytes pass the end of the data`);
    const start = this.pos;
    for (let i = start + len; i < start + padded; i++) {
      if (this.d[i] !== 0) throw this.fail("pad after the bytes is not zero");
    }
    this.pos += padded;
    return new TextDecoder().decode(this.d.subarray(start, start + len));
  }

  count(minBytesPerItem: number): number {
    const n = this.i32();
    if (n < 0 || n * minBytesPerItem > this.d.length - this.pos) throw this.fail(`count ${n} is negative or exceeds the remaining bytes`);
    return n;
  }

  /** The hierarchy's implicit root: an id with no class and no body. */
  implicitRoot(): void {
    const expected = this.next;
    if (this.i32() !== expected) throw this.fail(`implicit root id is not ${expected}`);
    this.objects.push({ cls: 0, body: undefined });
  }

  /** Whether the next words are exactly `words` (from the cursor, without moving it). */
  nextWordsAre(words: readonly number[]): boolean {
    if (this.d.length - this.pos < 4 * words.length) return false;
    return words.every((w, i) => this.view.getInt32(this.pos + 4 * i, true) === w);
  }

  /** Whether the next pointer is a finished object of class `cls` (a back-reference) or a new one of that class. */
  nextIsPointer(cls: number): boolean {
    if (this.d.length - this.pos < 8) return false;
    const lead = this.view.getInt32(this.pos, true);
    const next = this.view.getInt32(this.pos + 4, true);
    if (lead === this.next) return next === cls;
    if (lead !== 1 || next < FIRST_ID || next >= this.next) return false;
    const ref = this.objects[next - FIRST_ID];
    return ref.body !== undefined && ref.cls === cls;
  }

  /** A pointer slot: 0 null, [1][id] a finished object, [next][class] a new object whose body `readBody` reads. */
  ptr(allowed: readonly number[], readBody: (cls: number) => unknown, allowNull = true, allowBack = true): unknown {
    const lead = this.i32();
    if (lead === 0) {
      if (allowNull) return null;
      throw this.fail("null pointer in a slot that needs an object");
    }
    if (lead === 1) {
      if (!allowBack) throw this.fail("back-reference in a slot that needs a new object");
      const id = this.i32();
      if (id < FIRST_ID || id >= this.next) throw this.fail(`back-reference to unknown id ${id}`);
      const ref = this.objects[id - FIRST_ID];
      if (ref.body === undefined) throw this.fail(`back-reference to unfinished object ${id}`);
      if (!allowed.includes(ref.cls)) throw this.fail(`back-reference to class ${ref.cls}, which this slot does not allow`);
      return ref.body;
    }
    if (lead !== this.next) throw this.fail(`pointer ${lead} is neither 0, 1 nor the next id ${this.next}`);
    const cls = this.i32();
    if (!allowed.includes(cls)) throw this.fail(`class ${cls}, which this slot does not allow`);
    if (this.depth === MAX_NESTING) throw this.fail(`nesting deeper than ${MAX_NESTING}`);
    const index = this.objects.length;
    this.objects.push({ cls, body: undefined });
    this.depth++;
    const body = readBody(cls);
    this.depth--;
    this.objects[index] = { cls, body };
    return body;
  }

  /** Zero bytes to a multiple of 8, then the end of the data. */
  end(): void {
    if (this.d.length !== ((this.pos + 7) & ~7)) throw this.fail("data does not end at the zero pad to a multiple of 8");
    for (let i = this.pos; i < this.d.length; i++) {
      if (this.d[i] !== 0) throw this.fail("end pad is not zero");
    }
    this.pos = this.d.length;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Logical hierarchy (LcOpNwdLogicalHierarchy): the tree, with the names, groups and property tabs of its nodes.
// ---------------------------------------------------------------------------------------------------------------

interface Tab {
  kind: "tab";
  name: string;
  props: Property[];
}

interface HierarchyNode {
  cls: number;
  name: string;
  x: number;
  tabs: Tab[];
  material: string | null;
  children: HierarchyNode[];
}

interface Username {
  display: string | null;
  internal: string | null;
}

// Marks a slot body that is read and dropped (a class-185 asset, a class-200 selector, a class-27 light).
const DROPPED = { kind: "dropped" } as const;

const ATTRIBUTE_CLASSES = [86, 31, 40, 41, 39, 79, 200] as const;

class HierarchyReader {
  private readonly r: ObjectReader;

  constructor(d: Uint8Array) {
    this.r = new ObjectReader(d, "LcOpNwdLogicalHierarchy");
  }

  read(): { top: HierarchyNode[]; r: ObjectReader } {
    const k = this.r.count(4);
    for (let i = 0; i < k; i++) this.r.count(0);
    this.r.implicitRoot();
    const top = this.nodes(k === 0 ? [22, 53, 32] : [53, 32]);
    if (this.r.i32() !== 1) throw this.r.fail("hierarchy tail is not 1");
    this.r.end();
    return { top, r: this.r };
  }

  private nodes(allowed: readonly number[]): HierarchyNode[] {
    const count = this.r.count(8);
    const out: HierarchyNode[] = [];
    for (let i = 0; i < count; i++) {
      out.push(this.r.ptr(allowed, (cls) => this.body(cls), false) as HierarchyNode);
    }
    return out;
  }

  private body(cls: number): unknown {
    switch (cls) {
      case 53:
      case 22:
      case 32:
        return this.node(cls);
      case 52:
        return this.username();
      case 86:
        return this.propertyTab();
      case 31:
        return this.material();
      case 40:
        return this.transform(3);
      case 41:
        return this.transform(7);
      case 39:
        return this.matrix();
      case 79:
        return this.hyperlinks();
      case 200:
        return this.extra();
      case 185:
        this.materialJson();
        return DROPPED;
      default:
        throw this.r.fail(`class ${cls} has no body reader`);
    }
  }

  private usernameSlot(): Username {
    return this.r.ptr([52], (cls) => this.body(cls), false) as Username;
  }

  private username(): Username {
    const display = this.r.str();
    const internal = this.r.str();
    return { display, internal };
  }

  // NODE53 / NODE22: name, username, flags, X, attributes, and for 53 the children. NODE32 has one more string first
  // and a partition trailer after its children.
  private node(cls: number): HierarchyNode {
    if (cls === 32) this.r.str();
    const name = this.r.str();
    const username = this.usernameSlot();
    this.r.i32(); // flags: bit 0 is hidden
    const x = this.r.i32();
    const attributes = this.r.count(4);
    const tabs: Tab[] = [];
    let material: string | null = null;
    for (let i = 0; i < attributes; i++) {
      // A null slot takes a root of the LcOaPartitionProps streams, which this reader does not read: it is passed over.
      const value = this.r.ptr([...ATTRIBUTE_CLASSES], (c) => this.body(c));
      if (value === null) continue;
      const kind = (value as { kind?: string }).kind;
      if (kind === "tab") tabs.push(value as Tab);
      else if (kind === "material" && material === null) material = (value as { name: string | null }).name ?? "";
    }
    const children = cls === 32 || cls === 53 ? this.nodes([22, 53]) : [];
    if (cls === 32) this.partitionTrailer();
    const label = name ?? username.display ?? "";
    return { cls, name: label, x, tabs, material, children };
  }

  // Class 86: [str name][ptr 52][i32 flags][i32 n] n x ([ptr 52 key][i32 type][value]).
  private propertyTab(): Tab {
    const name = this.r.str();
    const username = this.usernameSlot();
    this.r.i32();
    const count = this.r.count(12);
    const props: Property[] = [];
    for (let i = 0; i < count; i++) {
      const key = this.usernameSlot();
      const type = this.r.i32();
      const value = this.value(type);
      if (value !== null) props.push({ name: key.display ?? key.internal ?? "", kind: kindOf(type), value });
    }
    const tab = name ?? username.display ?? "";
    return { kind: "tab", name: tab, props };
  }

  // The value of a property by its type (docs/format-notes.md §2.2): none, doubles, integers, strings, times, pointers and points.
  private value(type: number): string | number | null {
    switch (type) {
      case 0:
        return null;
      case 1:
      case 6:
      case 7:
      case 10:
      case 11:
        return this.r.f64();
      case 2:
      case 3:
        return this.r.i32();
      case 4:
      case 9:
        return this.r.str();
      case 5:
        // A time: Unix seconds, kept as text.
        return new Date(this.r.i64() * 1000).toISOString();
      case 8:
        return this.usernameSlot().display;
      case 12:
        this.r.f64();
        this.r.f64();
        this.r.f64();
        return null;
      case 13:
        this.r.f64();
        this.r.f64();
        return null;
      case 15:
        return this.r.i64();
      default:
        throw this.r.fail(`property value type ${type} is unknown`);
    }
  }

  // Class 31: [str name][15 x f64], or the DWG form [str name][ptr 52][i32 0][14 x f64].
  private material(): { kind: "material"; name: string | null } {
    const name = this.r.str();
    if (this.r.nextIsPointer(52)) {
      this.usernameSlot();
      if (this.r.i32() !== 0) throw this.r.fail("class-31 material marker is not 0");
      for (let i = 0; i < 14; i++) this.r.f64();
    } else {
      for (let i = 0; i < 15; i++) this.r.f64();
    }
    return { kind: "material", name };
  }

  // Classes 40 and 41: [str name][i32 X][i32 flags], then the translation and, for 41, the rotation.
  private transform(doubles: number): { kind: "transform" } {
    this.r.str();
    this.r.i32();
    this.r.i32();
    for (let i = 0; i < doubles; i++) this.r.f64();
    return { kind: "transform" };
  }

  // Class 39: the head of class 40, 9 + 3 doubles, then [i32].
  private matrix(): { kind: "transform" } {
    this.r.str();
    this.r.i32();
    this.r.i32();
    for (let i = 0; i < 12; i++) this.r.f64();
    this.r.i32();
    return { kind: "transform" };
  }

  // Class 79: hyperlinks, each a name, a URL, a category pointer and its attachment points.
  private hyperlinks(): typeof DROPPED {
    this.r.str();
    this.r.i32();
    this.r.i32();
    const count = this.r.count(16);
    for (let i = 0; i < count; i++) {
      this.r.str();
      this.r.str();
      this.r.ptr([52], (cls) => this.body(cls));
      const points = this.r.count(24);
      for (let p = 0; p < points; p++) {
        this.r.f64();
        this.r.f64();
        this.r.f64();
      }
    }
    return DROPPED;
  }

  // Class 200: [str name][i32 X][i32 Y], then an inline or shared asset or a selector. A shared asset index is taken
  // as one word: its table (LcOpSharedNodes) is not read, so a texture named there is not known.
  private extra(): typeof DROPPED {
    this.r.str();
    const x = this.r.i32();
    const y = this.r.i32();
    if (x === 0 && y === 0 && (this.r.peekI32() === 0 || this.r.nextWordsAre([1, 0]))) {
      this.r.i32();
    } else {
      this.assetOrShared();
    }
    return DROPPED;
  }

  // A class-185 asset, or a shared index: a lead word of 2 or more that is neither the next new id nor a class-185 pointer.
  private assetOrShared(): void {
    const lead = this.r.peekI32();
    if (lead >= 2 && lead !== this.r.next && !this.r.nextIsPointer(185)) {
      this.r.i32();
      return;
    }
    this.r.ptr([185], (cls) => this.body(cls), true);
  }

  // Class 185: [str JSON][str metadata][i32 count], then count items [str name][i32 embedded][str path] (+ [str][i64][payload]).
  private materialJson(): void {
    this.r.str();
    this.r.str();
    const count = this.r.count(12);
    for (let i = 0; i < count; i++) {
      this.r.str();
      const embedded = this.r.i32();
      if (embedded !== 0 && embedded !== 1) throw this.r.fail(`class-185 item flag ${embedded} is neither 0 nor 1`);
      this.r.str();
      if (embedded === 1) {
        this.r.str();
        const length = this.r.i64();
        if (length < 0 || length > this.r.d.length - this.r.pos) throw this.r.fail("class-185 payload passes the end");
        this.r.pos += (length + 3) & ~3;
      }
    }
  }

  // Class 32's trailer (docs/format-notes.md §2.2): its lights, then the source metadata, then two ints.
  private partitionTrailer(): void {
    if (this.r.i32() !== 2) throw this.r.fail("partition trailer does not start with 2");
    const lights = this.r.count(8);
    for (let i = 0; i < lights; i++) {
      const following = i + 1 < lights;
      this.r.ptr([27], (cls) => this.lightBody(cls, following), false);
    }
    for (let i = 0; i < 3; i++) this.r.f64();
    this.r.i32();
    this.r.str();
    this.r.i32();
    this.r.i32();
    this.r.i32();
    for (let i = 0; i < 6; i++) this.r.f64();
    this.r.i32();
    this.r.str();
    this.r.i32();
    this.r.str();
    for (let i = 0; i < 7; i++) this.r.f64();
    this.r.i32();
    this.r.i32();
  }

  // Class 27: [i32 1][i32 selector, or a new class-185 asset][12 doubles]; the short form, with an asset and a following
  // light, has no thirteenth double. Lights are read and dropped.
  private lightBody(_cls: number, following: boolean): typeof DROPPED {
    if (this.r.i32() !== 1) throw this.r.fail("class-27 light marker is not 1");
    const hasAsset = this.r.peekI32() !== 0 && this.r.peekI32() !== 1;
    if (!hasAsset) {
      this.r.i32();
    } else {
      this.assetOrShared();
    }
    for (let i = 0; i < 12; i++) this.r.f64();
    const next = this.r.next;
    if (!hasAsset || !following || !this.r.nextWordsAre([next, 27, 1, next + 1, 185])) this.r.f64();
    return DROPPED;
  }
}

function kindOf(type: number): Property["kind"] {
  if (type === 1 || type === 6 || type === 7 || type === 10 || type === 11) return "number";
  if (type === 2 || type === 3 || type === 15) return "integer";
  return "text";
}

/** One occurrence of a node in the expanded tree: its preorder index is `seq` (docs/format-notes.md §2.2). */
interface Occurrence {
  seq: number;
  cls: number;
  name: string;
  parent: number;
  /** the name of the top-level group it sits in, or "" for the root's own children's own names */
  group: string;
  /** the node's own tabs, and its material name when it has one */
  tabs: Tab[];
  material: string | null;
}

/** The preorder of the tree: the root first, then every occurrence in stored order, a shared subtree walked at each place. */
/**
 * The most occurrences the expanded tree may have. A shared subtree is walked at each place it is named, so a
 * hierarchy whose nodes share their children can expand exponentially: the limit is checked as each one is added.
 */
const OCCURRENCES_MAX = 1 + 4 * 1024 * 1024;

function expandTree(top: HierarchyNode[]): Occurrence[] {
  const out: Occurrence[] = [{ seq: 0, cls: 0, name: "", parent: -1, group: "", tabs: [], material: null }];
  const stack: { node: HierarchyNode; parent: number; group: string }[] = [];
  for (let i = top.length - 1; i >= 0; i--) stack.push({ node: top[i], parent: 0, group: "" });
  while (stack.length > 0) {
    const { node, parent, group } = stack.pop()!;
    const seq = out.length;
    const here = parent === 0 ? node.name : group;
    out.push({ seq, cls: node.cls, name: node.name, parent, group: here, tabs: node.tabs, material: node.material });
    if (out.length > OCCURRENCES_MAX) throw new Error("the hierarchy is larger than the reader's limit");
    for (let i = node.children.length - 1; i >= 0; i--) stack.push({ node: node.children[i], parent: seq, group: here });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Fragments (LcOpNwdFragments): each leaf's geometry record with its pose, appearance and colour.
// ---------------------------------------------------------------------------------------------------------------

interface Pose {
  translation: [number, number, number];
  rotation: [number, number, number, number];
  scale: number;
  /** a class-17 pose's matrix: the images of the local axes, then the origin, column by column (16 numbers) */
  matrix: number[] | null;
}

interface Look {
  r: number;
  g: number;
  b: number;
  transparency: number;
}

interface Fragment {
  seq: number;
  record: number;
  primitives: number;
  pose: Pose;
  look: Look;
}

const FRAGMENT_CLASSES = [13];
const POSE_CLASSES = [14, 15, 16, 17];
const APPEARANCE_CLASSES = [55];
const MATERIAL_CLASSES = [54];
const GEOMETRY_CLASSES = [93];

function fragmentsOf(d: Uint8Array): Fragment[] {
  const r = new ObjectReader(d, "LcOpNwdFragments");
  // Some writers put one zero word between the count and the first record, marked by [100][13] after it.
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const padded = d.length >= 16 && view.getInt32(4, true) === 0 && view.getInt32(8, true) === 100 && view.getInt32(12, true) === 13;
  // The shortest fragment (a null pose, back-referenced appearance and geometry) takes 52 bytes.
  const count = r.count(52);
  if (padded) r.i32();
  const out: Fragment[] = [];
  const body = (cls: number): unknown => fragmentBody(r, cls);
  for (let i = 0; i < count; i++) {
    out.push(r.ptr(FRAGMENT_CLASSES, body, false, false) as Fragment);
  }
  r.end();
  return out;
}

function fragmentBody(r: ObjectReader, cls: number): unknown {
  const body = (c: number): unknown => fragmentBody(r, c);
  switch (cls) {
    case 13: {
      r.f64();
      const primitives = r.i32();
      r.i32();
      r.i32();
      const seq = r.i32();
      const pose = r.ptr(POSE_CLASSES, body) as Pose | null;
      const look = r.ptr(APPEARANCE_CLASSES, body, false) as Look;
      const geometry = r.ptr(GEOMETRY_CLASSES, body, false) as { record: number; centre: [number, number, number] };
      return {
        seq,
        record: geometry.record,
        primitives,
        pose: pose ?? { translation: geometry.centre, rotation: [0, 0, 0, 1], scale: 1, matrix: null },
        look,
      } satisfies Fragment;
    }
    case 14: {
      const t = finite3(r);
      return { translation: t, rotation: [0, 0, 0, 1], scale: 1, matrix: null } satisfies Pose;
    }
    case 15:
    case 16: {
      const t = finite3(r);
      const q: [number, number, number, number] = [finite(r), finite(r), finite(r), finite(r)];
      const s = cls === 16 ? finite(r) : 1;
      if (s === 0) throw r.fail("pose scale is 0");
      return { translation: t, rotation: q, scale: s, matrix: null } satisfies Pose;
    }
    case 17: {
      const x = matrixRow(r);
      const y = matrixRow(r);
      const z = matrixRow(r);
      if (r.f32() !== 1) throw r.fail("class-17 homogeneous coordinate is not 1");
      const t = finite3(r);
      const det = x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
      return {
        translation: t,
        rotation: [0, 0, 0, 1],
        scale: det < 0 ? -1 : 1,
        matrix: [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, t[0], t[1], t[2], 1],
      } satisfies Pose;
    }
    case 55: {
      // [flags][ptr 54], then with flags & 32 a material asset: a shared index, a new asset or a back-reference.
      // The texture a class-185 asset names is not used here.
      const flags = r.i32();
      const look = r.ptr(MATERIAL_CLASSES, body, false) as Look;
      if ((flags & 32) === 0) return look;
      let newInline = false;
      const lead = r.peekI32();
      if (lead >= 2 && lead !== r.next && !r.nextIsPointer(185)) {
        r.i32();
      } else {
        newInline = r.peekI32() === r.next;
        r.ptr([185], body, true);
      }
      if (flags === 0x71 && r.i32() !== 0) throw r.fail("appearance flag 0x71 has a nonzero trailing word");
      // For flag 0x61, a 1 before a new geometry is a trailer, as is a zero before one (after a new inline asset).
      if ((flags === 0x61 && (r.peekI32() === 0 || r.nextWordsAre([1, r.next, 93]))) || (newInline && r.nextWordsAre([0, r.next, 93]))) {
        r.i32();
      }
      return look;
    }
    case 54: {
      const v: number[] = [];
      for (let i = 0; i < 14; i++) {
        const f = r.f32();
        if (!Number.isFinite(f)) throw r.fail("class-54 value is not finite");
        v.push(f);
      }
      return { r: v[3], g: v[4], b: v[5], transparency: v[13] } satisfies Look;
    }
    case 93: {
      for (let i = 0; i < 6; i++) r.f32();
      const centre = finite3(r);
      r.f32();
      r.i32();
      const record = r.i32();
      return { centre, record } as const;
    }
    case 185:
      // A material asset inside a fragment is read for its length only.
      readJsonAsset(r);
      return DROPPED;
    default:
      throw r.fail(`class ${cls} has no fragment body reader`);
  }
}

function readJsonAsset(r: ObjectReader): void {
  r.str();
  r.str();
  const count = r.count(12);
  for (let i = 0; i < count; i++) {
    r.str();
    const embedded = r.i32();
    if (embedded !== 0 && embedded !== 1) throw r.fail(`class-185 item flag ${embedded} is neither 0 nor 1`);
    r.str();
    if (embedded === 1) {
      r.str();
      const length = r.i64();
      if (length < 0 || length > r.d.length - r.pos) throw r.fail("class-185 payload passes the end");
      r.pos += (length + 3) & ~3;
    }
  }
}

function finite(r: ObjectReader): number {
  const v = r.f64();
  if (!Number.isFinite(v)) throw r.fail("pose value is not finite");
  return v;
}

function finite3(r: ObjectReader): [number, number, number] {
  return [finite(r), finite(r), finite(r)];
}

function matrixRow(r: ObjectReader): [number, number, number] {
  const row: [number, number, number] = [r.f32(), r.f32(), r.f32()];
  if (!row.every(Number.isFinite)) throw r.fail("pose value is not finite");
  if (r.f32() !== 0) throw r.fail("class-17 matrix row padding is not zero");
  return row;
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry records (LcOpNwdGeometry): triangle strips, polylines and points, with their stored normals and colours.
// ---------------------------------------------------------------------------------------------------------------

interface GeometryRecord {
  cls: number;
  /** render vertices, x y z each, flat */
  vertices: Float64Array;
  /** corners, three per triangle, indices into the render vertices */
  triangles: Int32Array;
  /** the polyline segments and the points a record of those classes holds */
  count: number;
}

class RecordReader {
  pos = 0;
  constructor(readonly d: Uint8Array) {}

  fail(rule: string): Error {
    return new Error(`${rule} at +${this.pos}`);
  }

  i32(): number {
    if (this.d.length - this.pos < 4) throw this.fail("unexpected end");
    const v = this.d[this.pos] | (this.d[this.pos + 1] << 8) | (this.d[this.pos + 2] << 16) | (this.d[this.pos + 3] << 24);
    this.pos += 4;
    return v;
  }

  byte(): number {
    if (this.pos >= this.d.length) throw this.fail("unexpected end");
    return this.d[this.pos++];
  }

  expect(v: number, rule: string): void {
    const at = this.pos;
    if (this.i32() !== v) {
      this.pos = at;
      throw this.fail(rule);
    }
  }

  pad(alignment: number): void {
    while (this.pos % alignment !== 0) {
      if (this.byte() !== 0) throw this.fail("pad byte is not zero");
    }
  }

  /** TOKENS(count, fresh): one lead byte per run, copy, repeat, axis code or literal; padded to 4. */
  tokens(count: number, fresh: number, axisCodes: boolean): Int32Array {
    if (count < 0 || count > 64 * (this.d.length - this.pos)) throw this.fail("token count passes the end");
    const values = new Int32Array(count);
    let n = 0;
    let next = 0;
    const distance = (d: number, at: number): number => {
      if (d >= 1 && d <= n) return d;
      throw this.fail(`back-reference distance is out of range (${at})`);
    };
    while (n < count) {
      const at = this.pos;
      const b = this.byte();
      // A run or a repeat writes `add` values at once; every other lead writes one.
      const add = b <= 0x3f ? b + 1 : b >= 0x80 && b <= 0xbf ? b - 0x7f : 1;
      if (add > count - n) throw this.fail(`token passes the count (${at})`);
      if (b <= 0x3f) {
        for (let i = 0; i < add; i++) values[n++] = next++;
      } else if (b <= 0x7f) {
        values[n] = values[n - distance(b - 0x40, at)];
        n++;
      } else if (b <= 0xbf) {
        if (n === 0) throw this.fail("repeat has no previous value");
        values.fill(values[n - 1], n, n + add);
        n += add;
      } else if (axisCodes && b >= 0xd0 && b <= 0xd5) {
        values[n++] = 0xcf - b;
      } else if (b >= 0xe0 && b <= 0xef) {
        const d = ((b & 0x0f) << 8) | this.byte();
        values[n] = values[n - distance(d, at)];
        n++;
      } else if (b === 0xf0) {
        const literal = (this.byte() << 8) | this.byte();
        if (literal >= next) throw this.fail("literal is not below the next fresh value");
        values[n++] = literal;
      } else {
        throw this.fail("lead byte is undefined");
      }
    }
    if (next !== fresh) throw this.fail("tokens do not introduce exactly the fresh values");
    this.pad(4);
    return values;
  }

  /** PACKED(count, width): values most significant bit first, from little-endian words whose unused tail bits are 0. */
  packed(count: number, width: number): Int32Array {
    const bits = count * width;
    const words = Math.ceil(bits / 32);
    if (words > (this.d.length - this.pos) / 4) throw this.fail("packed words pass the end");
    const start = this.pos;
    const used = bits % 32;
    if (used !== 0) {
      const last = start + 4 * (words - 1);
      const w = this.d[last] | (this.d[last + 1] << 8) | (this.d[last + 2] << 16) | (this.d[last + 3] << 24);
      if ((w >>> 0) & (0xffffffff >>> used)) throw this.fail("unused packed bit is set");
    }
    const values = new Int32Array(count);
    for (let k = 0; k < count; k++) {
      let v = 0;
      for (let t = 0; t < width; t++) {
        const j = k * width + t;
        const at = start + 4 * (j >>> 5);
        const word = this.d[at] | (this.d[at + 1] << 8) | (this.d[at + 2] << 16) | (this.d[at + 3] << 24);
        v = v * 2 + ((word >>> (31 - (j & 31))) & 1);
      }
      values[k] = v;
    }
    this.pos = start + 4 * words;
    return values;
  }
}

/** One record of the geometry: [100][cls] and its slots (docs/format-notes.md §2.6). Triangle, line and point classes only. */
function parseRecord(rec: Uint8Array, normalBits: number): GeometryRecord {
  const r = new RecordReader(rec);
  const view = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  r.expect(100, "record id is not 100");
  const cls = r.i32();
  if (cls !== 94 && cls !== 95 && cls !== 96) throw r.fail(`class ${cls} is not 94, 95 or 96`);
  r.expect(101, "position object id is not 101");
  r.expect(60, "position class is not 60");
  const p1 = r.i32();
  if (p1 <= 0) throw r.fail("render vertex count is not positive");
  if (p1 > rec.length) throw r.fail("render vertex count is above the record length");
  const p2 = r.i32();
  if (p2 <= 0 || p2 % 3 !== 0) throw r.fail("position float count is not a positive multiple of 3");
  if (p2 > (rec.length - r.pos) / 4) throw r.fail("positions pass the end");
  const npos = p2 / 3;
  if (p1 < npos) throw r.fail("render vertex count is below the position count");
  const positions = new Float64Array(p2);
  for (let i = 0; i < p2; i++) {
    const v = view.getFloat32(r.pos + 4 * i, true);
    if (!Number.isFinite(v)) throw r.fail("position is not finite");
    positions[i] = v;
  }
  r.pos += 4 * p2;
  const map = p1 === npos ? null : r.tokens(p1, npos, false);

  // UV slot: a raw or a quantised map. Its values are read for their length and dropped.
  let nextId = 102;
  let at = r.pos;
  let id = r.i32();
  if (id !== 0) {
    if (id !== nextId++) throw r.fail(`slot id is out of order (${at})`);
    r.expect(61, "UV class is not 61");
    const n = r.i32();
    if (n === p1) {
      const fc = r.i32();
      if (fc <= 0 || fc % 2 !== 0) throw r.fail("UV float count is not positive and even");
      r.pos += 4 * fc;
      if (fc / 2 !== p1) r.tokens(p1, fc / 2, false);
    } else if (n === -p1) {
      r.pos += 16;
      const w = r.i32();
      const bu = w & 0xff;
      const bv = w >> 8;
      if (w >> 16 !== 0 || (bu === 0 && bv === 0)) throw r.fail("UV bit widths are not two bytes with one non-zero");
      const m = r.i32();
      if (m <= 0 || m > p1) throw r.fail("UV value count is not in 1..p1");
      r.packed(m, bu + bv);
      if (m !== p1) r.tokens(p1, m, false);
    } else {
      throw r.fail("UV count is neither p1 nor -p1");
    }
  }

  // Normal slot: a palette of B-bit vectors, read to its end; the vectors are not kept.
  let hasNormals = false;
  at = r.pos;
  id = r.i32();
  if (id !== 0) {
    if (id !== nextId++) throw r.fail(`slot id is out of order (${at})`);
    r.expect(100, "normal class is not 100");
    r.expect(-p1, "normal count is not -p1");
    const pal = r.i32();
    if (pal < 0 || pal > 0x2aaaaaaa) throw r.fail("normal palette size is out of range");
    r.packed(3 * pal, normalBits);
    if (pal !== p1) r.tokens(p1, pal, true);
    hasNormals = true;
  }

  // Colour slot: a palette of [A][B][G][R] entries, read for its length and dropped (the fragment's colour is used).
  at = r.pos;
  id = r.i32();
  if (id !== 0) {
    if (id !== nextId++) throw r.fail(`slot id is out of order (${at})`);
    r.expect(58, "colour class is not 58");
    r.expect(5634, "colour flag is not 5634");
    r.expect(-p1, "colour count is not -p1");
    const cpal = r.i32();
    if (cpal <= 0) throw r.fail("colour palette size is not positive");
    if (4 * cpal > rec.length - r.pos) throw r.fail("colour entries pass the end");
    r.pos += 4 * cpal;
    if (cpal !== p1) r.tokens(p1, cpal, false);
  }

  if (cls === 94 && !hasNormals) throw r.fail("slot set does not match the class");
  if (cls === 96) {
    const flag = r.i32();
    if (flag !== 0 && flag !== 1) throw r.fail("point record flag is neither 0 nor 1");
    r.pad(8);
    if (r.pos !== rec.length) throw r.fail("record does not end at its TOC length");
    return { cls, vertices: positions, triangles: new Int32Array(0), count: p1 };
  }

  const count = r.i32();
  if (count <= 0) throw r.fail("primitive count is not positive");
  const bits = r.i32();
  if (bits < 1 || bits > 31) throw r.fail("primitive length width is not in 1..31");
  if (r.i32() !== count) throw r.fail("second primitive count differs");
  const lengths = r.packed(count, bits);
  let sum = 0;
  for (const len of lengths) {
    if (len < (cls === 95 ? 2 : 3)) throw r.fail("primitive length is too short");
    sum += len;
  }

  if (cls === 95) {
    if (sum !== p1) throw r.fail("primitive lengths do not sum to p1");
    r.pad(8);
    if (r.pos !== rec.length) throw r.fail("record does not end at its TOC length");
    let segments = 0;
    for (const len of lengths) segments += len - 1;
    return { cls, vertices: mapVertices(positions, map, p1), triangles: new Int32Array(0), count: segments };
  }

  const s = r.i32();
  if (s < 0) throw r.fail("corner count is negative");
  if (s > 0 && s <= p1) throw r.fail("corner count is not above p1");
  const cornerCount = s === 0 ? p1 : s;
  const corners = s === 0 ? Int32Array.from({ length: p1 }, (_, i) => i) : r.tokens(s, p1, false);
  if (sum !== cornerCount) throw r.fail("primitive lengths do not sum to the corner count");
  r.pad(8);
  if (r.pos !== rec.length) throw r.fail("record does not end at its TOC length");

  const triangles = new Int32Array(3 * (cornerCount - 2 * count));
  let k = 0;
  let start = 0;
  for (const len of lengths) {
    for (let i = 0; i + 2 < len; i++) {
      const a = corners[start + i];
      const b = corners[start + i + 1];
      // Odd strip triangles swap their first two corners, so every triangle stays counter-clockwise.
      triangles[k++] = i % 2 === 0 ? a : b;
      triangles[k++] = i % 2 === 0 ? b : a;
      triangles[k++] = corners[start + i + 2];
    }
    start += len;
  }
  return { cls, vertices: mapVertices(positions, map, p1), triangles, count: triangles.length / 3 };
}

/** The render vertices' positions: the position of each render vertex through the map, or the positions themselves. */
function mapVertices(positions: Float64Array, map: Int32Array | null, p1: number): Float64Array {
  if (map === null) return positions;
  const out = new Float64Array(3 * p1);
  for (let i = 0; i < p1; i++) {
    const src = 3 * map[i];
    out[3 * i] = positions[src];
    out[3 * i + 1] = positions[src + 1];
    out[3 * i + 2] = positions[src + 2];
  }
  return out;
}

/** The records of the geometry segment, cut by the TOC's record lengths from the chunks' inflated bytes. */
function geometryRecords(data: Uint8Array, chunks: Uint8Array[]): Uint8Array[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = v.getInt32(0, true);
  const ch = v.getInt32(4, true);
  if (ch !== chunks.length) throw new Error("the geometry TOC's chunk count does not match the chunks");
  const body = 8 + 4 * ch + 4 * count;
  if (count < 0 || data.length !== Math.ceil(body / 8) * 8) throw new Error("the geometry TOC's length is not 8 + 4ch + 4N rounded up to 8");
  const lengths: number[] = [];
  for (let k = 0; k < count; k++) {
    const len = v.getInt32(8 + 4 * ch + 4 * k, true);
    if (len <= 0 || len % 8 !== 0) throw new Error("a geometry record length is not a positive multiple of 8");
    lengths.push(len);
  }
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const block = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    block.set(c, at);
    at += c.length;
  }
  if (lengths.reduce((s, l) => s + l, 0) !== total) throw new Error("the geometry record lengths do not sum to the chunks' inflated length");
  const out: Uint8Array[] = [];
  let off = 0;
  for (const len of lengths) {
    out.push(block.subarray(off, off + len));
    off += len;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The model: parts from fragments, placed, named by the tree and coloured by each fragment's look.
// ---------------------------------------------------------------------------------------------------------------

/** The file's length unit: a Revit loader writes feet, and no other file names one (docs/format-notes.md §2.1). */
function loaderUnit(bytes: Uint8Array, sections: NavisworksSection[]): { mm: number } | null {
  if (sections.length === 0) return null;
  const start = firstZlib(bytes, sections[0].offset + sections[0].headerLength, bytes.length);
  if (start < 0) return null;
  let text: string;
  try {
    text = decodeLatin1(zlibAt(bytes, start, bytes.length).data);
  } catch {
    return null;
  }
  return /LcNwcLoaderPlugin:lcldrevit|nwexportrevit/.test(text) ? { mm: MM_PER_FOOT } : null;
}

/** The fragment's placement of one vertex: s R(q) v + t, or the class-17 matrix. Returns the placed point. */
function placer(p: Pose): (x: number, y: number, z: number) => [number, number, number] {
  if (p.matrix) {
    const m = p.matrix;
    return (x, y, z) => [
      x * m[0] + y * m[4] + z * m[8] + m[12],
      x * m[1] + y * m[5] + z * m[9] + m[13],
      x * m[2] + y * m[6] + z * m[10] + m[14],
    ];
  }
  const [qx0, qy0, qz0, qw0] = p.rotation;
  const n = Math.hypot(qx0, qy0, qz0, qw0) || 1;
  const qx = qx0 / n;
  const qy = qy0 / n;
  const qz = qz0 / n;
  const qw = qw0 / n;
  const s = p.scale;
  const [tx, ty, tz] = p.translation;
  const r = [
    1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw),
    2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw),
    2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy),
  ];
  return (x, y, z) => [
    s * (r[0] * x + r[1] * y + r[2] * z) + tx,
    s * (r[3] * x + r[4] * y + r[5] * z) + ty,
    s * (r[6] * x + r[7] * y + r[8] * z) + tz,
  ];
}

/** Whether a placement reverses winding: a negative scale, or a negative determinant of the linear part. */
function mirrors(p: Pose): boolean {
  if (p.matrix) {
    const m = p.matrix;
    return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]) < 0;
  }
  return p.scale < 0;
}

/**
 * The file's triangles as parts. A Navisworks cache holds the model in one tree: each leaf is an element, its group the
 * top-level node above it. Fragments of one leaf with one colour are one part.
 */
export function parseNavisworks(bytes: Uint8Array, name: string, stats?: NavisworksStats): MeshFile {
  const sections = navisworksSections(bytes);
  if (sections.length === 0 || !asciiOf(bytes, 0, Math.min(bytes.length, 10)).startsWith(SECTION)) {
    throw new Error(`${name} is not a Navisworks file: it has no #LcUStream header`);
  }
  const entries = navisworksDirectory(bytes);
  if (!entries) throw new Error(`${name} has no DbCache directory: the lenient scan of files without one is not read`);
  const federation = segmentNamed(entries, "LcOpNwdLogicalHierarchy") === undefined && segmentNamed(entries, "LcOpNwdFragments") === undefined;
  if (federation) throw new Error(`${name} names no geometry: it is a federation, use readNwf`);

  const warnings: string[] = [];
  const skipped: Record<string, number> = {};
  const skip = (kind: string, n = 1): void => {
    skipped[kind] = (skipped[kind] ?? 0) + n;
  };

  const hierarchyEntry = segmentNamed(entries, "LcOpNwdLogicalHierarchy");
  let top: HierarchyNode[] = [];
  let occurrences: Occurrence[] = [{ seq: 0, cls: 0, name, parent: -1, group: "", tabs: [], material: null }];
  if (hierarchyEntry) {
    try {
      top = new HierarchyReader(segmentData(bytes, hierarchyEntry).data).read().top;
      occurrences = expandTree(top);
    } catch (e) {
      warnings.push(`the model tree was not read (${(e as Error).message}); parts are named by their fragment`);
    }
  } else {
    warnings.push("the file has no model tree; parts are named by their fragment");
  }

  const fragmentsEntry = segmentNamed(entries, "LcOpNwdFragments");
  const geometryEntry = segmentNamed(entries, "LcOpNwdGeometry");
  if (!fragmentsEntry || !geometryEntry) throw new Error(`${name} has no geometry segment`);
  const fragments = fragmentsOf(segmentData(bytes, fragmentsEntry).data);
  const geo = segmentData(bytes, geometryEntry);
  if (!geo.chunks) throw new Error(`${name}: the geometry segment has no chunks`);
  const rawRecords = geometryRecords(geo.data, geo.chunks);

  // Records parse with B = 16 (.nwc) or 8 (.nwd); a record that parses at neither is skipped and counted.
  const parsed: (GeometryRecord | null)[] = rawRecords.map((rec) => {
    try {
      return parseRecord(rec, 16);
    } catch {
      try {
        return parseRecord(rec, 8);
      } catch {
        return null;
      }
    }
  });
  const unitInfo = loaderUnit(bytes, sections);
  if (!unitInfo) warnings.push("the file does not name its length unit, so its coordinates are taken as metres");

  const parts = new Map<string, PartDraft>();
  if (stats) {
    stats.chunks = geo.chunks.length;
    stats.fragments = fragments.length;
    stats.records = rawRecords.length;
    stats.recordsParsed = parsed.filter((r) => r !== null).length;
    stats.primitives = fragments.reduce((s, f) => s + f.primitives, 0);
    stats.triangles = 0;
    stats.fragmentMismatches = 0;
  }
  for (let k = 0; k < fragments.length; k++) {
    const frag = fragments[k];
    const rec = parsed[frag.record - 1];
    if (!rec) {
      skip("record", 1);
      continue;
    }
    if (stats && rec.cls === 94 && rec.triangles.length / 3 !== frag.primitives) stats.fragmentMismatches++;
    if (stats && rec.cls === 94) stats.triangles += rec.triangles.length / 3;
    if (rec.cls !== 94) {
      skip(rec.cls === 95 ? "polyline" : "point", 1);
      continue;
    }
    // Without a tree every fragment stands alone; with one, a fragment must name a class-22 leaf or it is left out.
    const tree = occurrences.length > 1;
    const leaf = tree ? occurrences[frag.seq] : undefined;
    if (tree && (!leaf || leaf.cls !== 22)) {
      skip("unlinked fragment", 1);
      continue;
    }
    const place = placer(frag.pose);
    const flip = mirrors(frag.pose);
    const colour = `${frag.look.r}|${frag.look.g}|${frag.look.b}|${frag.look.transparency}`;
    const key = leaf ? `${frag.seq}|${colour}` : `fragment ${frag.seq} ${k}|${colour}`;
    let part = parts.get(key);
    if (!part) {
      const parent = leaf ? occurrences[leaf.parent] : undefined;
      part = {
        name: leaf?.name || parent?.name || name,
        faces: new FacesBuilder(),
        color: { r: frag.look.r, g: frag.look.g, b: frag.look.b },
        ...(leaf?.group ? { group: leaf.group } : {}),
        ...(parent?.name ? { tag: parent.name } : {}),
        ...(frag.look.transparency > 0 ? { opacity: 1 - frag.look.transparency } : {}),
        ...(leaf && leaf.tabs.length > 0 ? { extras: { ifc: { psets: psetsOf(leaf.tabs) } } } : {}),
      };
      parts.set(key, part);
    }
    const v = rec.vertices;
    const placed = new Float64Array(v.length);
    for (let i = 0; i < v.length; i += 3) {
      const [x, y, z] = place(v[i], v[i + 1], v[i + 2]);
      placed[i] = x;
      placed[i + 1] = y;
      placed[i + 2] = z;
    }
    const t = rec.triangles;
    for (let i = 0; i < t.length; i += 3) {
      const a = t[i];
      const b = flip ? t[i + 2] : t[i + 1];
      const c = flip ? t[i + 1] : t[i + 2];
      part.faces.add([
        placed[3 * a], placed[3 * a + 1], placed[3 * a + 2],
        placed[3 * b], placed[3 * b + 1], placed[3 * b + 2],
        placed[3 * c], placed[3 * c + 1], placed[3 * c + 2],
      ]);
    }
  }

  const out = [...parts.values()].filter((p) => p.faces.faces > 0).map(finishPart);
  const result: MeshFile = {
    parts: out,
    skipped,
    warnings,
    // Navisworks is z up; a file that names no unit is taken as metres
    frame: { mm: unitInfo?.mm ?? 1000, yUp: false },
  };
  return result;
}

/** A leaf's property tabs as property sets, by tab name, the way the IFC reader puts its sets (extras.ifc.psets). */
function psetsOf(tabs: Tab[]): PropertySets {
  // Tabs are merged by name in a Map, so a tab named `constructor` or `__proto__` is an own key of the sets rather than
  // a lookup into Object.prototype (which made the read throw, or lost the tab's properties).
  const merged = new Map<string, Property[]>();
  for (const tab of tabs) {
    merged.set(tab.name, [...(merged.get(tab.name) ?? []), ...tab.props]);
  }
  const sets: PropertySets = {};
  for (const [name, props] of merged) {
    Object.defineProperty(sets, name, { value: props, enumerable: true, writable: true, configurable: true });
  }
  return sets;
}

/**
 * A Navisworks file as the import reads it: a .nwc or .nwd as its model (parseNavisworks); a .nwf federation, which holds
 * no geometry of its own, is refused with the models it names, so they can be opened instead.
 */
export function navisworksModel(bytes: Uint8Array, name: string): MeshFile {
  const header = asciiOf(bytes, 0, Math.min(bytes.length, 10)).startsWith(SECTION);
  const entries = header ? navisworksDirectory(bytes) : null;
  const federation = entries !== null && segmentNamed(entries, "LcOpNwdLogicalHierarchy") === undefined && segmentNamed(entries, "LcOpNwdFragments") === undefined && entries.some((e) => /LcOpNwf/.test(e.name));
  if (federation || /\.nwf$/i.test(name)) {
    const models = [...new Set(readNwf(bytes).map((p) => p.split(/[\\/]/).pop() ?? p))];
    throw new Error(models.length ? `${name} is a Navisworks federation (.nwf): it holds no geometry of its own. Open the models it names: ${models.join(", ")}` : `${name} is a Navisworks federation (.nwf), which holds no geometry of its own: open the .nwc or .nwd files it names`);
  }
  return parseNavisworks(bytes, name);
}

/**
 * A .nwf federation's model list: the files its scene set and path map name (.nwc, .nwd or .nwf), as stored,
 * with doubled backslashes made single. Their placements (the per-model transforms) are not decoded here; the
 * file opens nothing in the browser, since the models it names are separate files.
 */
export function readNwf(bytes: Uint8Array): string[] {
  const entries = navisworksDirectory(bytes);
  if (!entries) return [];
  const names: string[] = [];
  for (const entry of entries) {
    if (!/LcOpNwfSceneSet|LcOpNwfPathMap/.test(entry.name)) continue;
    const text = decodeLatin1(segmentData(bytes, entry).data);
    for (const m of nwfPaths(text)) {
      const path = m.replace(/\\\\/g, "\\").replace(/^[^\x21-\x7e]+/, "");
      if (path.length > 0 && !names.includes(path)) names.push(path);
    }
  }
  return names;
}

/**
 * The matches of /[\x20-\x7e]+?\.(?:nwc|nwd|nwf)/gi in a text, found in one pass. The regex it replaces ran from each
 * position and, failing there, from the next, which is quadratic on a long run of printable text with no extension in
 * it. Here a match starts at the first printable character of a run and ends at the first extension after one of its
 * characters, the same match the regex takes there; a run that ends with no extension gives nothing, as the regex does.
 */
function nwfPaths(text: string): string[] {
  const out: string[] = [];
  let start = -1;
  for (let j = 0; j < text.length; j++) {
    const c = text.charCodeAt(j);
    if (c < 0x20 || c > 0x7e) {
      start = -1;
      continue;
    }
    if (start < 0) start = j;
    if (j > start && c === 0x2e && /^(?:nwc|nwd|nwf)$/i.test(text.slice(j + 1, j + 4))) {
      out.push(text.slice(start, j + 4));
      start = -1;
      j += 3;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Small helpers.
// ---------------------------------------------------------------------------------------------------------------

function indexOfAscii(bytes: Uint8Array, text: string, from: number): number {
  const first = text.charCodeAt(0);
  for (let i = from; i <= bytes.length - text.length; i++) {
    if (bytes[i] !== first) continue;
    let ok = true;
    for (let j = 1; j < text.length; j++) {
      if (bytes[i + j] !== text.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function asciiOf(bytes: Uint8Array, from: number, to: number): string {
  let s = "";
  for (let i = from; i < to; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

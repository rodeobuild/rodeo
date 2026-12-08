// Checks the Navisworks reader under Node. Run from web/:
//   npx tsx packages/navisworks/src/navisworks.check.ts
// Every file is built here, in memory: the section headers, zlib streams (Rodeo's own deflate), the DbCache
// directory, a logical hierarchy with names, groups and a property tab, fragments with each pose kind, a
// geometry segment with a TOC, and records of each class (strips, a corner token map, polylines, points, a
// quantised record that must be refused). NWD_SAMPLES=<folder> also walks a folder of public .nwc, .nwd and
// .nwf files, one row per file: name, lichunk, navisworks number, geometry chunks, parts, triangles and what
// was skipped.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { deflate } from "@rodeo.build/codecs";
import {
  navisworksDirectory,
  navisworksModel,
  navisworksSections,
  parseNavisworks,
  readNwf,
  type NavisworksStats,
} from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

// ---------------------------------------------------------------------------------------------------------------
// A writer for the grammar the reader takes: little-endian words, doubles and i64s aligned to 8 from the stream
// start, zero-padded strings, and object pointers that take the next id.
// ---------------------------------------------------------------------------------------------------------------

class W {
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
function username(w: W, display: string, internal: string): void {
  w.ptr(52).str(display).str(internal);
}

// A leaf or group in the test tree: its name, class, attribute transforms and property tabs.
interface TNode {
  cls: 22 | 53;
  name: string;
  tabs?: { name: string; props: { key: string; type: number; value: number | string }[] }[];
  children?: TNode[];
}

function writeNode(w: W, n: TNode): void {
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
function hierarchyStream(top: TNode[]): Uint8Array {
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
type TPose =
  | { kind: "null" }
  | { kind: 14; t: number[] }
  | { kind: 15; t: number[]; q: number[] }
  | { kind: 17; rows: number[][]; t: number[] };

interface TFrag {
  seq: number;
  record: number;
  primitives: number;
  pose: TPose;
  colour: number[];
  /** the geometry box and centre (the record's own positions' box and its offset) */
  centre: number[];
}

function fragmentStream(frags: TFrag[]): Uint8Array {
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
    } else if (p.kind === 15) {
      w.ptr(15);
      for (const v of p.t) w.f64(v);
      for (const v of p.q) w.f64(v);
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
function recordBytes(o: {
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

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The geometry segment (4-byte prefix, one chunk stream, the TOC stream last), as the directory describes it. */
function geometrySegment(records: Uint8Array[]): { seg: Uint8Array; b: number } {
  const block = concat(records);
  const chunk = deflate(block);
  const w = new W();
  w.i32(records.length).i32(1).i32(chunk.length);
  for (const r of records) w.i32(r.length);
  w.pad(8);
  const toc = deflate(w.bytesOf());
  return { seg: concat([new Uint8Array([0, 0, 1, 0]), chunk, toc]), b: toc.length };
}

const LINE_NW = (lichunk: string): string => `#LcUStream-V1.1 binary double release C ${lichunk}\n`;
const LINE_NW1 = "#LcUStream-V1.1 binary double release utf8 navisworks:448 lizlib\n";
const te = (s: string): Uint8Array => new TextEncoder().encode(s);

/**
 * A whole file: section 0 (its header, a partition header stream naming the loader when `loader` is given, then the
 * segments), section 1 (its header, seven zeros, the DbCache directory). Entries name each segment by its offset.
 */
function buildFile(segments: { name: string; data: Uint8Array; kind: "zlib" | "geometry"; b?: number }[], loader: string | null): Uint8Array {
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

function i64(v: number): number[] {
  const out: number[] = [];
  let x = BigInt(v);
  for (let i = 0; i < 8; i++) {
    out.push(Number(x & 0xffn));
    x >>= 8n;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The tests.
// ---------------------------------------------------------------------------------------------------------------

// 1. Headers: two sections, the first lichunk-008 and the second utf8 with navisworks:448 and lizlib.
{
  const file = buildFile([], null);
  const secs = navisworksSections(file);
  check(secs.length === 2, "the header scan finds two sections");
  check(secs[0].encoding === "C" && secs[0].marker === "lichunk-008" && secs[0].navisworks === null, "section 0 is C lichunk-008 with no navisworks: token");
  check(secs[1].encoding === "utf8" && secs[1].marker === "lizlib" && secs[1].navisworks === 448, "section 1 is utf8 lizlib navisworks:448");
}

// 2. A header-only file (two headers, no newline between them) lists its sections and has no directory.
{
  const skel = te(`${LINE_NW("lichunk-008").trimEnd()}#LcUStream-V1.1 binary double release utf8 navisworks:238`);
  const secs = navisworksSections(skel);
  check(secs.length === 2 && secs[1].navisworks === 238, "a header-only file with no newline between headers lists both");
  check(navisworksDirectory(skel) === null, "a header-only file has no directory and reads nothing");
}

// The records of one file, each on a null pose so its placed vertices are its own: faces and the skip counts.
function recordFaces(bytes: Uint8Array): { faces: number[][]; skipped: Record<string, number>; stats: NavisworksStats } {
  const st = {} as NavisworksStats;
  const f = parseNavisworks(oneRecordFile(bytes), "record.nwc", st);
  return { faces: f.parts.flatMap((p) => p.faces), skipped: f.skipped, stats: st };
}

// 3. A strip of four corners gives two triangles, the second turned as the odd triangle of a strip is.
const positions = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
];
{
  const quad = recordFaces(recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4 }));
  check(quad.faces.length === 2, "a strip of four corners gives two triangles");
  // An .nwd's palette is 8 bits a value: the 16-bit reading fails on the words, and the 8-bit one takes the record.
  const quad8 = recordFaces(recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4, normalBits: 8 }));
  check(JSON.stringify(quad8.faces) === JSON.stringify(quad.faces), "a record with 8-bit normals (an .nwd's) reads the same triangles");
  // Triangle 1 is (p0,p1,p2); triangle 2 is (p2,p1,p3): its first two corners swapped, so it stays counter-clockwise.
  check(
    JSON.stringify(quad.faces) === JSON.stringify([[0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 0, 1, 0, 0, 1, 1, 0]]),
    "strip triangles alternate their winding (p0,p1,p2 then p2,p1,p3)",
  );
}

// 4. The corner token map: corners [0,1,2,0] written as a run of 0..2 then a copy of 0 at distance 3.
{
  const tok = recordFaces(
    recordBytes({ cls: 94, positions: positions.slice(0, 3), lengths: [4], bits: 3, corners: { s: 4, tokens: [0x02, 0x43] } }),
  );
  check(
    JSON.stringify(tok.faces) === JSON.stringify([[0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 0, 1, 0, 0, 0, 0, 0]]),
    "a corner token map (a run, then a copy at distance 3) expands to the strip's corners",
  );
}

// 5. A polyline and a point are not faces: each is skipped and counted. A quantised record (negative render vertex
//    count) fails both widths and is skipped as a bad record.
{
  const poly = recordFaces(recordBytes({ cls: 95, positions: positions.slice(0, 4), lengths: [2, 2], bits: 3 }));
  check(poly.faces.length === 0 && poly.skipped.polyline === 1, "a polyline record is skipped and counted as a polyline");
  const point = recordFaces(recordBytes({ cls: 96, positions: positions.slice(0, 2) }));
  check(point.faces.length === 0 && point.skipped.point === 1, "a point record is skipped and counted as a point");
  const quantised = recordFaces(recordBytes({ cls: 94, positions: positions.slice(0, 3), lengths: [3], bits: 2, p1: -3 }));
  check(quantised.faces.length === 0 && quantised.skipped.record === 1, "a quantised record is refused (negative render vertex count) and counted as a bad record");
}

// 6. A whole file: three groups' leaves with each pose kind, a merged leaf, a polyline and a point, and the units.
const top: TNode[] = [
  {
    cls: 53,
    name: "Level 1",
    children: [
      {
        cls: 22,
        name: "Wall A",
      },
      {
        cls: 22,
        name: "Wall B",
      },
    ],
  },
  {
    cls: 53,
    name: "Level 2",
    children: [
      {
        cls: 22,
        name: "Door",
        tabs: [{ name: "Fire", props: [
          { key: "Rating", type: 2, value: 60 },
          { key: "Finish", type: 4, value: "Oak" },
          { key: "Width", type: 1, value: 0.9 },
        ] }],
      },
      { cls: 22, name: "Line" },
    ],
  },
];
// Preorder: root 0, Level 1 1, Wall A 2, Wall B 3, Level 2 4, Door 5, Line 6.
const s2 = Math.SQRT1_2;
const records = [
  recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4 }), // record 1: a quad (2 triangles)
  recordBytes({ cls: 94, positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], lengths: [3], bits: 3 }), // record 2: one triangle
  recordBytes({ cls: 95, positions: positions.slice(0, 4), lengths: [2, 2], bits: 3 }), // record 3: a polyline
  recordBytes({ cls: 96, positions: positions.slice(0, 2) }), // record 4: points
];
const frags: TFrag[] = [
  { seq: 2, record: 1, primitives: 2, pose: { kind: 15, t: [10, 0, 0], q: [0, 0, s2, s2] }, colour: [0.2, 0.4, 0.6], centre: [0, 0, 0] },
  { seq: 3, record: 2, primitives: 1, pose: { kind: 14, t: [0, 5, 0] }, colour: [1, 0, 0], centre: [0, 0, 0] },
  { seq: 5, record: 1, primitives: 2, pose: { kind: 17, rows: [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 20] }, colour: [0, 1, 0], centre: [0, 0, 0] },
  { seq: 6, record: 3, primitives: 2, pose: { kind: "null" }, colour: [0, 0, 1], centre: [0, 0, 0] },
  { seq: 2, record: 4, primitives: 0, pose: { kind: "null" }, colour: [0, 0, 0], centre: [0, 0, 0] },
  { seq: 2, record: 2, primitives: 1, pose: { kind: "null" }, colour: [0.2, 0.4, 0.6], centre: [0, 0, 0] },
];
const hier = hierarchyStream(top);
const frag = fragmentStream(frags);
const geo = geometrySegment(records);
const revit = buildFile(
  [
    { name: "cache\\LcOpNwdLogicalHierarchy", data: hier, kind: "zlib" },
    { name: "cache\\LcOpNwdFragments", data: frag, kind: "zlib" },
    { name: "cache\\LcOpNwdGeometry", data: geo.seg, kind: "geometry", b: geo.b },
  ],
  "LcNwcLoaderPlugin:lcldrevit",
);
{
  const st = {} as NavisworksStats;
  const file = parseNavisworks(revit, "synthetic.nwc", st);
  const byName = (n: string) => file.parts.filter((p) => p.name === n);
  check(file.parts.length === 3, `the synthetic file gives three parts (Wall A, Wall B, Door; Line is a polyline and is skipped): got ${file.parts.length}`);
  check(byName("Wall A").length === 1 && byName("Wall A")[0].faces.length === 3, "Wall A's two fragments with one colour merge into one part of three triangles");
  const wallA = byName("Wall A")[0];
  check(wallA.group === "Level 1" && wallA.tag === "Level 1", "Wall A is grouped under Level 1 and tagged with its parent");
  // Pose 15: a quarter turn about z then a shift of (10,0,0): the vertex (1,0,0) goes to (10,1,0).
  const hasPt = (faces: number[][], x: number, y: number, z: number) => faces.some((f) => [0, 3, 6].some((i) => near(f[i], x, 1e-4) && near(f[i + 1], y, 1e-4) && near(f[i + 2], z, 1e-4)));
  check(hasPt(wallA.faces, 10, 1, 0), "a class-15 pose turns and shifts a vertex: (1,0,0) becomes (10,1,0)");
  check(wallA.color !== undefined && near(wallA.color.r, 0.2) && near(wallA.color.b, 0.6), "the fragment's diffuse colour is the part's colour");
  const wallB = byName("Wall B")[0];
  check(wallB && hasPt(wallB.faces, 1, 5, 0), "a class-14 pose shifts a vertex: (1,0,0) becomes (1,5,0)");
  const door = byName("Door")[0];
  check(door && door.group === "Level 2", "Door is grouped under Level 2");
  // Pose 17 with a negative determinant: the vertex (1,0,0) goes to (-1,0,20), and the winding turns over.
  check(door && hasPt(door.faces, -1, 0, 20), "a class-17 pose with a mirrored basis places its vertices");
  check(door && near(door.faces[0][0], 0) && near(door.faces[0][2], 20) && near(door.faces[0][3], 0, 1e-4) && near(door.faces[0][4], 1, 1e-4), "a mirrored pose turns each face's winding (its second corner is the third vertex)");
  const psets = (door?.extras as { ifc?: { psets?: Record<string, { name: string; kind: string; value: unknown }[]> } } | undefined)?.ifc?.psets;
  check(psets?.Fire?.length === 3 && psets.Fire[0].name === "Rating" && psets.Fire[0].value === 60, "the leaf's property tab becomes a property set (Fire: Rating 60)");
  check(psets?.Fire?.[1]?.value === "Oak" && near(psets.Fire[2].value as number, 0.9), "the set keeps the string and the double values");
  check(file.frame?.mm === 304.8 && file.frame.yUp === false, "a Revit loader names feet: frame is 304.8 mm per unit, z up");
  check(file.warnings?.length === 0, "a file that reads cleanly gives no warnings");
  check(file.skipped.polyline === 1 && file.skipped.point === 1, `the polyline and the point fragments are skipped and counted: ${JSON.stringify(file.skipped)}`);
  check(st.fragments === 6 && st.fragmentMismatches === 0, "every triangle fragment's record gives its own primitive count (0 mismatches)");
  check(st.chunks === 1, "the geometry segment has one chunk stream");
}

// 7. The same file without a loader: no frame, and a warning that the unit is not named.
{
  const plain = buildFile(
    [
      { name: "cache\\LcOpNwdLogicalHierarchy", data: hier, kind: "zlib" },
      { name: "cache\\LcOpNwdFragments", data: frag, kind: "zlib" },
      { name: "cache\\LcOpNwdGeometry", data: geo.seg, kind: "geometry", b: geo.b },
    ],
    null,
  );
  const file = parseNavisworks(plain, "plain.nwc");
  check(file.frame?.mm === 1000 && file.frame.yUp === false, "a file that names no loader is taken as metres, z up");
  check((file.warnings ?? []).some((w) => w.includes("does not name its length unit") && w.includes("metres")), "and says its unit is not named and taken as metres");
  let federationSaid = "";
  try {
    navisworksModel(plain, "site.nwf");
  } catch (e) {
    federationSaid = e instanceof Error ? e.message : String(e);
  }
  check(federationSaid.includes("federation"), `a .nwf is refused as a federation (${federationSaid.slice(0, 80)})`);
}

// 8. A federation: a .nwf names its models and opens nothing.
{
  const nwf = buildFile(
    [
      { name: "cache\\LcOpNwfSceneSet", data: te("rme_basic_sample_project.nwc\u0000E:\\\\Work\\\\ENG\\\\rme_basic_sample_project.nwc"), kind: "zlib" },
    ],
    null,
  );
  let msg = "";
  try {
    parseNavisworks(nwf, "fed.nwf");
  } catch (e) {
    msg = (e as Error).message;
  }
  check(msg.includes("federation"), "a federation file is refused with a message that points to the model list");
  const names = readNwf(nwf);
  check(names.includes("rme_basic_sample_project.nwc"), "readNwf lists the models the scene set names");
}

// 9. Not Navisworks, and a truncated file, are refused with a message, not a crash.
{
  let msg = "";
  try {
    parseNavisworks(te("PK\u0003\u0004 not a navisworks file"), "x.nwc");
  } catch (e) {
    msg = (e as Error).message;
  }
  check(msg.includes("not a Navisworks file"), "a file with no LcUStream header is refused by name");
  let msg2 = "";
  try {
    parseNavisworks(revit.subarray(0, 300), "cut.nwc");
  } catch (e) {
    msg2 = (e as Error).message;
  }
  check(msg2.length > 0, "a truncated file is refused with a message");
}

// A file holding one geometry record, on one fragment with a null pose, colour black and the record's own box.
function oneRecordFile(bytes: Uint8Array): Uint8Array {
  const geoSeg = geometrySegment([bytes]);
  return buildFile(
    [
      { name: "cache\\LcOpNwdLogicalHierarchy", data: hierarchyStream([]), kind: "zlib" },
      { name: "cache\\LcOpNwdFragments", data: fragmentStream([{ seq: 0, record: 1, primitives: 0, pose: { kind: "null" }, colour: [0, 0, 0], centre: [0, 0, 0] }]), kind: "zlib" },
      { name: "cache\\LcOpNwdGeometry", data: geoSeg.seg, kind: "geometry", b: geoSeg.b },
    ],
    null,
  );
}

// 10. NWD_SAMPLES=<folder>: walk the public files, one row per file.
const samples = process.env.NWD_SAMPLES;
if (samples) {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  for (const file of walk(samples).filter((f) => /\.(nwc|nwd|nwf)$/i.test(f))) {
    const bytes = new Uint8Array(readFileSync(file));
    const name = file.slice(samples.length + 1);
    const secs = navisworksSections(bytes);
    const lichunk = secs[0]?.marker ?? "-";
    const nav = secs[1]?.navisworks ?? "-";
    if (/\.nwf$/i.test(file)) {
      console.log(`${name}\t${lichunk}\tnavisworks ${nav}\tfederation: ${readNwf(bytes).join(" | ")}`);
      continue;
    }
    const st = {} as NavisworksStats;
    try {
      const f = parseNavisworks(bytes, name, st);
      const faces = f.parts.reduce((s, p) => s + p.faces.length, 0);
      console.log(`${name}\t${lichunk}\tnavisworks ${nav}\tchunks ${st.chunks}\tparts ${f.parts.length}\ttriangles ${faces}\tfragments ${st.fragments}\tskipped ${JSON.stringify(f.skipped)}\tmismatches ${st.fragmentMismatches}`);
    } catch (e) {
      console.log(`${name}\t${lichunk}\tnavisworks ${nav}\tERR ${(e as Error).message}`);
    }
  }
}

console.log(failures === 0 ? "all navisworks checks passed" : `${failures} navisworks check(s) failed`);
if (failures) process.exit(1);
